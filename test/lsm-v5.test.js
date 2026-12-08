/**
 * lsm-v5.7 提交路径回归。
 * 运行：npm install && npm test
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const SCRIPT = fs.readFileSync(path.join(__dirname, "..", "lsm-v5.js"), "utf8");
const Z0 = "\u200B";
const Z1 = "\u200C";
const SEP = "\u2063";

function encZ(s) {
  const bits = [...new TextEncoder().encode(s)].map((b) => b.toString(2).padStart(8, "0")).join("");
  return SEP + bits.replace(/0/g, Z0).replace(/1/g, Z1) + SEP;
}

function longLanding() {
  const q = new URLSearchParams({
    campaignid: "23324308508",
    adgroupid: "188861888385",
    keyword: "2000w inverter",
    gclid: "Cj0KCQjw" + "A".repeat(900),
    gad_source: "1",
  });
  const urlFull =
    "https://www.jyins.com/products/2000w-pure-sine-wave-inverter-12v-24v-48v-dc-to-ac-110v-220v.html?" +
    q.toString();
  return {
    ts: new Date().toISOString(),
    ref: "https://www.google.com/",
    urlFull,
    type: "付费投放",
    medium: "adwords/ppc",
    campaign: "23324308508",
    adId: "gclid:Cj0KCQjw",
  };
}

function page({ maxlength = "400", novalidate = true, required = false, extra = "" } = {}) {
  return `<!DOCTYPE html><html lang="zh-CN"><body>
    <form class="wpcf7-form" id="cf7" action="/contact/#wpcf7-f6-o1" method="post"${novalidate ? " novalidate" : ""}>
      <input type="hidden" name="_wpcf7" value="6">
      <input type="text" name="your-name" value="张三">
      <input type="tel" name="your-tel" value="1012777">
      <textarea name="your-message"${maxlength ? ` maxlength="${maxlength}"` : ""}${required ? " required" : ""}></textarea>
      ${extra}
      <button type="submit">发送</button>
    </form>
  </body></html>`;
}

async function boot({ html, config, landing, url } = {}) {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (err) => {
    if (String(err && err.message || err).includes("requestSubmit")) return;
    throw err;
  });
  const dom = new JSDOM(html || page(), {
    url: url || "https://www.jyins.com/contact/",
    referrer: "https://www.google.com/",
    pretendToBeVisual: true,
    runScripts: "dangerously",
    virtualConsole,
  });
  const { window } = dom;
  window.TextEncoder = TextEncoder;
  window.TextDecoder = TextDecoder;
  window.__LS_CONFIG = config || {};
  const beacons = [];
  let lastBlobText = "";
  const NativeBlob = window.Blob;
  window.Blob = function Blob(parts, options) {
    lastBlobText = (parts || []).map((part) => (typeof part === "string" ? part : "")).join("");
    return new NativeBlob(parts, options);
  };
  Object.defineProperty(window.navigator, "sendBeacon", {
    configurable: true,
    writable: true,
    value: (target) => {
      beacons.push({ url: String(target), text: lastBlobText });
      return true;
    },
  });
  window.fetch = async (input) => {
    const u = String(input);
    if (u.includes("trace")) return { ok: true, text: async () => "fl=1\nip=203.0.113.8\n" };
    return { ok: true, json: async () => ({ ip: "203.0.113.8" }), text: async () => "" };
  };
  if (landing) window.localStorage.setItem("lsm_first_landing", JSON.stringify(landing));
  window.eval(SCRIPT);
  if (window.document.readyState === "loading") {
    window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  }
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  return { dom, window, beacons };
}

async function readBeacons(beacons, expectedUrl = "https://tr.junj.cc/cj") {
  return beacons
    .filter((b) => b.url === expectedUrl)
    .map((b) => ({ text: b.text, params: new URLSearchParams(b.text) }));
}

function formOf(window) {
  const form = window.document.querySelector("form");
  const message = form.querySelector('textarea[name="your-message"]');
  const button = form.querySelector('button[type="submit"]');
  return { form, message, button };
}

test("广告落地页隐写长度会超过留言 maxlength，也会超过 1800 截断线", () => {
  const landing = longLanding();
  const payload = encZ(JSON.stringify({
    来源类型: landing.type,
    首落地页: landing.urlFull,
    当前页面: "https://www.jyins.com/contact/",
  }));
  assert.ok(landing.urlFull.length > 1000);
  assert.ok(payload.length > 1800, "零宽隐写应长于信标旧截断阈值");
  assert.ok(payload.length > 400, "零宽隐写应长于常见 textarea maxlength");
});

test("点击提交不改留言，信标保留全文和跟踪字段", async () => {
  const landing = longLanding();
  const raw = JSON.stringify(landing);
  const { window, beacons } = await boot({ landing });
  const { form, message, button } = formOf(window);
  const original = "需要一台 2000W 逆变器，请报价。\n电话已填。";
  message.value = original;
  let seenAtBubble = null;
  let submitFired = false;
  form.addEventListener("submit", () => {
    submitFired = true;
    seenAtBubble = message.value;
  });
  button.click();
  assert.equal(submitFired, true);
  assert.equal(message.value, original);
  assert.equal(seenAtBubble, original);
  assert.equal(message.validity.tooLong, false);
  assert.ok(message.value.length <= 400);

  const hits = await readBeacons(beacons);
  assert.equal(hits.length, 1);
  const p = hits[0].params;
  assert.equal(p.get("your-message"), original);
  assert.equal(p.get("your-name"), "张三");
  assert.equal(p.get("your-tel"), "1012777");
  assert.equal(p.get("_wpcf7"), "6");
  assert.equal(p.get("form_source"), "lsm-v5.7");
  assert.equal(p.get("LSM_landing"), raw);
  assert.equal(p.get("page_language"), "zh-cn");
  assert.equal(p.get("LS_IP"), "203.0.113.8");
  assert.equal(p.get("site_domain"), "www.jyins.com");
  assert.equal(p.get("campaignid"), "23324308508");
  assert.ok(p.get("gclid").startsWith("Cj0KCQjw"));
  assert.equal(p.get("referer"), "https://www.google.com/");
  assert.equal(p.get("LSM_client_source_type"), "付费投放");
  assert.ok(p.get("visitor_id"));
  assert.ok(p.get("session_id"));
  const touches = JSON.parse(p.get("LSM_touches"));
  assert.ok(Array.isArray(touches) && touches.length >= 1);
  assert.equal(hits[0].text.includes("[trimmed by lsm-v5]"), false);
  assert.equal(p.get("your-message").includes(Z0), false);
  assert.equal(p.get("your-message").includes(SEP), false);
  assert.equal(p.get("your-message").includes(landing.urlFull), false);
});

test("超过 1800 字的真实留言原样进入信标", async () => {
  const landing = longLanding();
  const { window, beacons } = await boot({
    html: page({ maxlength: "" }),
    landing,
  });
  const { form, message } = formOf(window);
  const original = "需要报价。".repeat(400);
  assert.ok(original.length > 1800);
  message.value = original;
  form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  assert.equal(message.value, original);
  const hits = await readBeacons(beacons);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].params.get("your-message"), original);
  assert.equal(hits[0].text.includes("[trimmed by lsm-v5]"), false);
  assert.equal(hits[0].params.get("form_source"), "lsm-v5.7");
  assert.ok(hits[0].params.get("LSM_landing").includes("campaignid=23324308508"));
});

test("字段里已有的零宽隐写会在提交前剥掉，maxlength 不再挡住发送", async () => {
  const landing = longLanding();
  const { window, beacons } = await boot({
    html: page({ maxlength: "80", novalidate: false }),
    landing,
  });
  const { form, message, button } = formOf(window);
  const original = "请发 2000W 逆变器报价。";
  const dirty = original + encZ(landing.urlFull);
  assert.ok(dirty.length > 80);
  message.value = dirty;
  assert.ok(dirty.length > Number(message.getAttribute("maxlength")));
  let seenAtSubmit = null;
  let submitFired = false;
  form.addEventListener("submit", () => {
    submitFired = true;
    seenAtSubmit = message.value;
  });
  button.click();
  assert.equal(message.value, original);
  assert.equal(seenAtSubmit, original);
  assert.ok(message.value.length <= Number(message.getAttribute("maxlength")));
  assert.equal(submitFired, true);
  const hits = await readBeacons(beacons);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].params.get("your-message"), original);
});

test("已追加的可见来源块会还原，普通留言里的相同字样保留", async () => {
  const landing = longLanding();
  const visible =
    "\n\n—— 来源信息 ——\n来源：付费投放（adwords/ppc）\n活动：23324308508\n首落地页：https://www.jyins.com/x\n当前页面：https://www.jyins.com/contact/";
  {
    const { window, beacons } = await boot({ html: page({ maxlength: "" }), landing });
    const { form, message } = formOf(window);
    const original = "请看参数后再联系我。";
    message.value = original + visible;
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    assert.equal(message.value, original);
    const hits = await readBeacons(beacons);
    assert.equal(hits[0].params.get("your-message"), original);
  }
  {
    const { window, beacons } = await boot({ html: page({ maxlength: "" }), landing });
    const { form, message } = formOf(window);
    const kept = "正文里提到 —— 来源信息 —— 但不是脚本追加的。";
    message.value = kept;
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    assert.equal(message.value, kept);
    const hits = await readBeacons(beacons);
    assert.equal(hits[0].params.get("your-message"), kept);
  }
});

test("stega=false 也不会把来源块写进留言", async () => {
  const landing = longLanding();
  const { window, beacons } = await boot({ config: { stega: false }, landing });
  const { form, message } = formOf(window);
  const original = "只想留一句真实需求。";
  message.value = original;
  form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  assert.equal(message.value, original);
  const hits = await readBeacons(beacons);
  assert.equal(hits[0].params.get("your-message"), original);
  assert.equal(hits[0].params.get("your-message").includes("—— 来源信息 ——"), false);
  assert.equal(hits[0].params.get("form_source"), "lsm-v5.7");
});

test("调试按钮注入隐写后，真正提交仍还原原文", async () => {
  const landing = longLanding();
  const { window, beacons } = await boot({ config: { debug: true }, landing, html: page({ maxlength: "" }) });
  const { form, message, button } = formOf(window);
  const original = "调试后也必须是这句。";
  message.value = original;
  const injectBtn = [...window.document.querySelectorAll("button")].find((b) => (b.textContent || "").includes("内部隐写"));
  assert.ok(injectBtn, "调试注入按钮应该挂上");
  injectBtn.click();
  assert.ok(message.value.includes(SEP));
  assert.ok(message.value.length > original.length + 100);
  button.click();
  assert.equal(message.value, original);
  const hits = await readBeacons(beacons);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].params.get("your-message"), original);
});

test("另一个超长字段也不会被打上截断标记", async () => {
  const landing = longLanding();
  const extra = '<textarea name="your-content"></textarea>';
  const { window, beacons } = await boot({ html: page({ maxlength: "", extra }), landing });
  const { form, message } = formOf(window);
  const content = form.querySelector('textarea[name="your-content"]');
  const msg = "留言很短。";
  const longContent = "补充说明。".repeat(500);
  assert.ok(longContent.length > 1800);
  message.value = msg;
  content.value = longContent;
  form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  assert.equal(message.value, msg);
  assert.equal(content.value, longContent);
  const hits = await readBeacons(beacons);
  assert.equal(hits[0].params.get("your-message"), msg);
  assert.equal(hits[0].params.get("your-content"), longContent);
  assert.equal(hits[0].text.includes("[trimmed by lsm-v5]"), false);
});

test("解码器仍能解出零宽载荷", async () => {
  const { window } = await boot({ landing: longLanding() });
  const decoded = window.__LSM_decode("前缀" + encZ(JSON.stringify({ 来源类型: "付费投放" })));
  assert.equal(JSON.stringify(decoded), JSON.stringify({ 来源类型: "付费投放" }));
});
