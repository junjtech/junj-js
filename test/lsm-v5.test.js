/**
 * lsm-v5.8 提交路径回归。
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

function assertNoHidden(text) {
  const value = text == null ? "" : String(text);
  assert.equal(value.includes(Z0), false);
  assert.equal(value.includes(Z1), false);
  assert.equal(value.includes(SEP), false);
  assert.equal(/[\u200B\u200C\u200D\u2060\u2063\uFEFF]/.test(value), false);
}

function dumpStorage(window) {
  const out = {};
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i);
    out[key] = window.localStorage.getItem(key);
  }
  return out;
}

async function boot({ html, config, landing, url, referrer, storage } = {}) {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (err) => {
    if (String(err && err.message || err).includes("requestSubmit")) return;
    throw err;
  });
  const domOptions = {
    url: url || "https://www.jyins.com/contact/",
    pretendToBeVisual: true,
    runScripts: "dangerously",
    virtualConsole,
  };
  if (referrer) domOptions.referrer = referrer;
  else if (referrer === undefined) domOptions.referrer = "https://www.google.com/";
  const dom = new JSDOM(html || page(), domOptions);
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
  if (storage) {
    for (const [key, value] of Object.entries(storage)) {
      window.localStorage.setItem(key, value);
    }
  }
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
    .map((b) => ({ url: b.url, text: b.text, params: new URLSearchParams(b.text) }));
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

test("点击提交在访客原文后追加可见来源块，信标保留跟踪字段", async () => {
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
  assert.ok(message.value.startsWith(original));
  assert.ok(message.value.includes("\n\n—— 来源信息 ——\n来源：付费投放（adwords/ppc）\n"));
  assert.equal(message.value.indexOf("—— 来源信息 ——"), message.value.lastIndexOf("—— 来源信息 ——"));
  assert.equal(seenAtBubble, message.value);
  assert.equal(message.validity.tooLong, false);
  assert.ok(message.value.length > original.length + 500);
  assert.equal(message.value.slice(0, original.length), original);
  assert.ok(message.value.slice(original.length).startsWith("\n\n—— 来源信息 ——"));
  assert.ok(message.value.includes("首落地页：" + landing.urlFull));
  assert.ok(message.value.includes("当前页面：https://www.jyins.com/contact/"));
  assert.ok(message.value.includes("gclid：" + new URL(landing.urlFull).searchParams.get("gclid")));
  assert.equal(message.value.includes("...[来源信息截断]"), false);
  assertNoHidden(message.value);

  const hits = await readBeacons(beacons);
  assert.equal(hits.length, 1);
  const p = hits[0].params;
  assert.equal(p.get("your-message"), message.value);
  assert.equal(p.get("your-name"), "张三");
  assert.equal(p.get("your-tel"), "1012777");
  assert.equal(p.get("_wpcf7"), "6");
  assert.equal(p.get("form_source"), "lsm-v5.8");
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
  assertNoHidden(p.get("your-message"));
});

test("直接访问加 utm_source 的可见块与历史邮件格式一致", async () => {
  const href = "https://www.grlgroup.com/grl-dness5-s8j-battery-fuse-link/?utm_source=chatgpt.com";
  const { window, beacons } = await boot({
    url: href,
    referrer: "",
    html: page({ maxlength: "" }),
  });
  const { form, message } = formOf(window);
  const original = "Hello Team,\nPlease provide your quotation.";
  message.value = original;
  form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  const block = [
    "",
    "",
    "—— 来源信息 ——",
    "来源：直接访问（(direct)）",
    "首落地页：" + href,
    "当前页面：" + href,
    "—— 广告参数 ——",
    "UTM来源：chatgpt.com",
  ].join("\n");
  assert.equal(message.value, original + block);
  assert.equal(message.value.indexOf(original), 0);
  assertNoHidden(message.value);
  const hits = await readBeacons(beacons);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].url, "https://tr.junj.cc/cj");
  const p = hits[0].params;
  assert.equal(p.get("your-message"), original + block);
  assert.equal(p.get("form_source"), "lsm-v5.8");
  assert.equal(p.get("LSM_client_source_type"), "直接访问");
  assert.equal(p.get("LSM_client_source_medium"), "(direct)");
  assert.equal(p.get("utm_source"), "chatgpt.com");
  assert.ok(p.get("LSM_landing"));
  assert.ok(p.get("visitor_id"));
  assert.ok(p.get("session_id"));
  assert.equal(hits[0].text.includes("[trimmed by lsm-v5]"), false);
  assertNoHidden(p.get("your-message"));
});

test("超过 1800 字的真实留言仍完整进入信标，并在末尾带来源块", async () => {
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
  assert.ok(message.value.startsWith(original));
  assert.ok(message.value.includes("\n\n—— 来源信息 ——\n"));
  assertNoHidden(message.value);
  const hits = await readBeacons(beacons);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].params.get("your-message"), message.value);
  assert.equal(hits[0].text.includes("[trimmed by lsm-v5]"), false);
  assert.equal(hits[0].params.get("form_source"), "lsm-v5.8");
  assert.ok(hits[0].params.get("LSM_landing").includes("campaignid=23324308508"));
});

test("字段里已有的零宽隐写会在提交前剥掉，再写可见来源块，maxlength 不再挡住发送", async () => {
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
  assert.ok(message.value.startsWith(original));
  assert.ok(message.value.includes("\n\n—— 来源信息 ——\n来源："));
  assert.equal(seenAtSubmit, message.value);
  assert.equal(message.validity.tooLong, false);
  assert.equal(submitFired, true);
  assertNoHidden(message.value);
  const hits = await readBeacons(beacons);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].params.get("your-message"), message.value);
  assertNoHidden(hits[0].params.get("your-message"));
});

const PARAM_LABELS = {
  campaignid: "广告系列ID",
  adgroupid: "广告组ID",
  keyword: "关键词",
  matchtype: "匹配类型",
  devicemodel: "设备型号",
  device: "设备",
  loc_physical_ms: "地理位置代码",
  campaignname: "活动名称",
  groupnname: "广告组名称",
  gad_source: "gad_source",
  gad_campaignid: "gad_campaignid",
  gclid: "gclid",
  utm_source: "UTM来源",
  utm_medium: "UTM媒介",
  utm_campaign: "UTM活动",
  utm_term: "UTM关键词",
  utm_content: "UTM内容",
};
const PARAM_EXPLAIN = {
  matchtype: { p: "精确匹配", e: "精确匹配", b: "广泛匹配" },
  device: { m: "移动", c: "电脑", t: "平板" },
  loc_physical_ms: { "1000010": "中国" },
  gad_source: { "1": "Google标准广告流量" },
};
const PICK_ORDER = Object.keys(PARAM_LABELS);

function visibleSourceBlock(landing, pageUrl) {
  const params = new URL(landing.urlFull).searchParams;
  const lines = ["", "", "—— 来源信息 ——", `来源：${landing.type}（${landing.medium}）`];
  if (landing.campaign) lines.push(`活动：${landing.campaign}`);
  if (landing.adId) lines.push(`广告ID：${landing.adId}`);
  lines.push(`首落地页：${landing.urlFull}`, `当前页面：${pageUrl}`);
  const paramLines = [];
  for (const key of PICK_ORDER) {
    const val = params.get(key);
    if (val == null || val === "") continue;
    const exp = PARAM_EXPLAIN[key] && PARAM_EXPLAIN[key][val];
    paramLines.push(`${PARAM_LABELS[key]}：${val}${exp ? `（${exp}）` : ""}`);
  }
  if (paramLines.length) lines.push("—— 广告参数 ——", ...paramLines);
  return lines.join("\n");
}

test("超出来源块上限时仍写入完整当前页面和广告参数，原文不截，maxlength 放宽到能提交", async () => {
  const gclid = "Cj0KCQjw" + "C".repeat(120);
  const params = new URLSearchParams({
    campaignid: "23324308508",
    keyword: "fusible batterie",
    gclid,
    gad_source: "1",
  });
  const urlFull = "https://fr.grlgroup.com/produits/fusible-batterie/?" + params.toString();
  const pageUrl = "https://fr.grlgroup.com/contact/devis-SENTINEL/";
  const landing = {
    ts: new Date().toISOString(),
    ref: "https://www.google.com/",
    urlFull,
    type: "付费投放",
    medium: "adwords/ppc",
    campaign: "23324308508",
    adId: "gclid:" + gclid,
  };
  const original = "开头必须保留。\n请寄一份报价。\n结尾这句也不能少。".repeat(40);
  assert.ok(original.length > 500, "原文本身要长过旧的来源块上限，避免测试只覆盖短留言");
  const block = visibleSourceBlock(landing, pageUrl);
  assert.ok(block.length > 500);
  assert.ok(block.includes("devis-SENTINEL"));
  const { window, beacons } = await boot({
    html: page({ maxlength: String(original.length), novalidate: false }),
    landing,
    url: pageUrl,
  });
  const { form, message, button } = formOf(window);
  message.value = original;
  let submitFired = false;
  form.addEventListener("submit", () => {
    submitFired = true;
  });
  button.click();
  assert.equal(submitFired, true);
  assert.equal(message.value, original + block);
  assert.equal(message.value.includes("...[来源信息截断]"), false);
  assert.equal(message.value.includes("[trimmed by lsm-v5]"), false);
  assert.equal(message.getAttribute("maxlength"), String(message.value.length));
  assert.equal(message.validity.tooLong, false);
  assertNoHidden(message.value);
  const hits = await readBeacons(beacons);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].params.get("your-message"), original + block);
  assertNoHidden(hits[0].params.get("your-message"));
});

test("来源块不到 500 字时被放下的广告参数也要完整出现", async () => {
  const params = {
    campaignid: "23324308508",
    adgroupid: "188861888385",
    keyword: "battery fuse",
    matchtype: "p",
    devicemodel: "iPhone",
    device: "m",
    loc_physical_ms: "1000010",
    campaignname: "FR Brand",
    groupnname: "Fuses",
    gad_source: "1",
    gad_campaignid: "23324308508",
    gclid: "Cj0KCQjwshort",
    utm_source: "google",
    utm_medium: "cpc",
    utm_campaign: "fr-brand",
    utm_term: "fusible",
    utm_content: "ad-1",
  };
  const urlFull = "https://fr.grlgroup.com/produits/fusible/?" + new URLSearchParams(params).toString();
  const pageUrl = "https://fr.grlgroup.com/contact/";
  const landing = {
    ts: new Date().toISOString(),
    ref: "https://www.google.com/",
    urlFull,
    type: "付费投放",
    medium: "adwords/ppc",
    campaign: params.campaignid,
    adId: "gclid:" + params.gclid,
  };
  const original = "Bonjour, merci d'envoyer un devis.";
  const block = visibleSourceBlock(landing, pageUrl);
  assert.ok(block.includes("UTM内容：ad-1"));
  assert.ok(block.includes("匹配类型：p（精确匹配）"));
  assert.ok(block.includes("设备：m（移动）"));
  assert.ok(block.includes("地理位置代码：1000010（中国）"));
  const { window, beacons } = await boot({
    html: page({ maxlength: String(original.length), novalidate: false }),
    landing,
    url: pageUrl,
  });
  const { form, message, button } = formOf(window);
  message.value = original;
  let submitFired = false;
  form.addEventListener("submit", () => {
    submitFired = true;
  });
  button.click();
  assert.equal(submitFired, true);
  assert.equal(message.value, original + block);
  assert.equal(message.value.includes("...[来源信息截断]"), false);
  assert.equal(message.getAttribute("maxlength"), String(message.value.length));
  assert.equal(message.validity.tooLong, false);
  assertNoHidden(message.value);
  const hits = await readBeacons(beacons);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].params.get("your-message"), original + block);
});

test("访客原文本身超过 maxlength 时不追加来源块，也不放宽 maxlength", async () => {
  const landing = longLanding();
  const { window, beacons } = await boot({
    html: page({ maxlength: "8", novalidate: false }),
    landing,
  });
  const { form, message, button } = formOf(window);
  const original = "这句话已经超过八个字";
  message.value = original;
  let submitFired = false;
  form.addEventListener("submit", () => {
    submitFired = true;
  });
  button.click();
  assert.equal(message.value, original);
  assert.equal(message.getAttribute("maxlength"), "8");
  assert.equal(message.value.includes("—— 来源信息 ——"), false);
  const hits = await readBeacons(beacons);
  // jsdom 会在校验失败时仍派发 submit。浏览器无 novalidate 时不会派发，因此没有信标。
  // 无论哪一种，留言都保持访客原文，信标若发出也不带来源块。
  if (submitFired) {
    assert.equal(hits.length, 1);
    assert.equal(hits[0].params.get("your-message"), original);
    assertNoHidden(hits[0].params.get("your-message"));
  } else {
    assert.equal(hits.length, 0);
  }
});

test("已有的可见来源块保留且不重复追加，正文里的相同字样也不被改写", async () => {
  const landing = longLanding();
  const visible =
    "\n\n—— 来源信息 ——\n来源：付费投放（adwords/ppc）\n活动：23324308508\n首落地页：https://www.jyins.com/x\n当前页面：https://www.jyins.com/contact/";
  {
    const { window, beacons } = await boot({ html: page({ maxlength: "" }), landing });
    const { form, message } = formOf(window);
    const original = "请看参数后再联系我。";
    message.value = original + visible;
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    assert.equal(message.value, original + visible);
    assert.equal(message.value.split("—— 来源信息 ——").length, 2);
    const hits = await readBeacons(beacons);
    assert.equal(hits[0].params.get("your-message"), original + visible);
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

test("无论 stega 开关，提交都写可见来源块，不写零宽", async () => {
  const landing = longLanding();
  const original = "只想留一句真实需求。";
  for (const config of [{}, { stega: false }, { stega: true }]) {
    const { window, beacons } = await boot({
      config,
      landing,
      html: page({ maxlength: "" }),
    });
    const { form, message } = formOf(window);
    message.value = original;
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    assert.ok(message.value.startsWith(original));
    assert.ok(message.value.includes("\n\n—— 来源信息 ——\n来源：付费投放（adwords/ppc）\n"));
    assertNoHidden(message.value);
    const hits = await readBeacons(beacons);
    assert.equal(hits[0].params.get("your-message"), message.value);
    assert.equal(hits[0].params.get("form_source"), "lsm-v5.8");
    assertNoHidden(hits[0].params.get("your-message"));
  }
});

test("调试按钮注入隐写后，真正提交改回可见来源块", async () => {
  const landing = longLanding();
  const { window, beacons } = await boot({ config: { debug: true }, landing, html: page({ maxlength: "" }) });
  const { message, button } = formOf(window);
  const original = "调试后也必须是这句。";
  message.value = original;
  const injectBtn = [...window.document.querySelectorAll("button")].find((b) => (b.textContent || "").includes("内部隐写"));
  assert.ok(injectBtn, "调试注入按钮应该挂上");
  injectBtn.click();
  assert.ok(message.value.includes(SEP));
  assert.ok(message.value.length > original.length + 100);
  button.click();
  assert.ok(message.value.startsWith(original));
  assert.ok(message.value.includes("\n\n—— 来源信息 ——\n来源："));
  assertNoHidden(message.value);
  const hits = await readBeacons(beacons);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].params.get("your-message"), message.value);
  assertNoHidden(hits[0].params.get("your-message"));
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
  assert.ok(message.value.startsWith(msg));
  assert.ok(message.value.includes("\n\n—— 来源信息 ——\n"));
  assert.equal(content.value, longContent);
  const hits = await readBeacons(beacons);
  assert.equal(hits[0].params.get("your-message"), message.value);
  assert.equal(hits[0].params.get("your-content"), longContent);
  assert.equal(hits[0].text.includes("[trimmed by lsm-v5]"), false);
  assertNoHidden(message.value);
});

test("解码器仍能解出零宽载荷", async () => {
  const { window } = await boot({ landing: longLanding() });
  const decoded = window.__LSM_decode("前缀" + encZ(JSON.stringify({ 来源类型: "付费投放" })));
  assert.equal(JSON.stringify(decoded), JSON.stringify({ 来源类型: "付费投放" }));
});

function jyinsPage() {
  return `<!DOCTYPE html><html lang="zh-CN"><body>
    <div id="header_2_search">
      <form class="header_2_search_form d-flex h-50 w-100 me-0 ms-auto justify-content-end" action="/?">
        <input class="form-control" type="text" placeholder="search" name="s" value="">
        <input type="hidden" name="post_type" value="product">
        <button class="btn btn-secondary" type="submit"><i class="bi bi-search"></i></button>
      </form>
    </div>
    <form class="wpcf7-form" id="cf7" action="/contact/#wpcf7-f6-o1" method="post" novalidate>
      <input type="hidden" name="_wpcf7" value="6">
      <input type="text" name="your-name" value="">
      <input type="email" name="your-email" value="">
      <textarea name="content" maxlength="200000"></textarea>
      <button type="submit">Send</button>
    </form>
  </body></html>`;
}

function jyinsOf(window) {
  const search = window.document.querySelector("form.header_2_search_form");
  const inquiry = window.document.querySelector("form.wpcf7-form");
  return {
    search,
    inquiry,
    searchButton: search.querySelector('button[type="submit"]'),
    searchIcon: search.querySelector("i"),
    message: inquiry.querySelector('textarea[name="content"]'),
    inquiryButton: inquiry.querySelector('button[type="submit"]'),
  };
}

const JYINS_URL = "https://www.jyins.com/2000w-pure-sine-wave-inverter/";

test("点击产品搜索按钮不上报询盘，也不改页面上的留言", async () => {
  const draft = "先写着，还没发送。";
  for (const click of ["button", "icon"]) {
    const { window, beacons } = await boot({
      html: jyinsPage(),
      url: JYINS_URL,
      landing: longLanding(),
    });
    const { searchButton, searchIcon, message } = jyinsOf(window);
    message.value = draft;
    (click === "icon" ? searchIcon : searchButton).click();
    const hits = await readBeacons(beacons);
    assert.deepEqual(hits.map((h) => h.params.get("LSM_client_fp")), [], click);
    assert.equal(message.value, draft, click);
    assert.equal(message.value.includes("—— 来源信息 ——"), false, click);
    assertNoHidden(message.value);
  }
});

test("提交产品搜索表单不上报询盘", async () => {
  const draft = "先写着，还没发送。";
  const { window, beacons } = await boot({
    html: jyinsPage(),
    url: JYINS_URL,
    landing: longLanding(),
  });
  const { search, message } = jyinsOf(window);
  message.value = draft;
  const fired = search.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  assert.equal(fired, true);
  const hits = await readBeacons(beacons);
  assert.deepEqual(hits.map((h) => h.params.get("LSM_client_fp")), []);
  assert.equal(message.value, draft);
  assert.equal(message.value.includes("—— 来源信息 ——"), false);
});

test("同一页真实询盘的点击和提交仍上报，并把可见来源块写回留言", async () => {
  const landing = longLanding();
  const original = "需要一台 2000W 逆变器，请报价。";
  for (const via of ["click", "submit"]) {
    const { window, beacons } = await boot({
      html: jyinsPage(),
      url: JYINS_URL,
      landing,
    });
    const { searchButton, inquiry, message, inquiryButton } = jyinsOf(window);
    message.value = "搜索前的草稿";
    searchButton.click();
    assert.equal(message.value, "搜索前的草稿");
    message.value = original;
    inquiry.querySelector('[name="your-name"]').value = "张三";
    inquiry.querySelector('[name="your-email"]').value = "a@example.com";
    if (via === "click") inquiryButton.click();
    else inquiry.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    assert.ok(message.value.startsWith(original), via);
    assert.ok(message.value.includes("\n\n—— 来源信息 ——\n来源：付费投放（adwords/ppc）\n"), via);
    assert.equal(message.value.indexOf("—— 来源信息 ——"), message.value.lastIndexOf("—— 来源信息 ——"), via);
    assertNoHidden(message.value);
    const hits = await readBeacons(beacons);
    assert.equal(hits.length, 1, via);
    const p = hits[0].params;
    assert.equal(p.get("content"), message.value, via);
    assert.equal(p.get("your-name"), "张三", via);
    assert.equal(p.get("your-email"), "a@example.com", via);
    assert.equal(p.get("form_source"), "lsm-v5.8", via);
    assert.equal(p.get("post_type"), null, via);
    assert.equal(p.get("LSM_client_fp").includes("post_type=product"), false, via);
    assert.ok(p.get("LSM_landing"), via);
    assert.ok(p.get("visitor_id"), via);
    assertNoHidden(p.get("content"));
    assert.equal(hits[0].text.includes("[trimmed by lsm-v5]"), false);
  }
});

async function replayVisits(steps) {
  let storage = {};
  let last = null;
  for (const step of steps) {
    last = await boot({
      html: page({ maxlength: "" }),
      url: step.url,
      referrer: step.referrer,
      storage,
    });
    storage = dumpStorage(last.window);
  }
  return last;
}

test("先自然搜索，后来广告点击，最后直接打开并提交：留言来源写成直接访问（付费投放）", async () => {
  const home = "https://www.floworkvalve.com/";
  const paidGlobe = "https://www.floworkvalve.com/product_category/globe-valve/?gad_source=1&gad_campaignid=20681053889&gclid=test-gclid-globe";
  const paidBall = "https://www.floworkvalve.com/product_category/ball-valve/?gad_source=1&gad_campaignid=24475354474&gclid=test-gclid-ball";
  const paidBallTranslated = paidBall + "#googtrans(en|es)";
  const directBall = "https://www.floworkvalve.com/product_category/ball-valve/";
  const { window, beacons } = await replayVisits([
    { url: home, referrer: "https://www.google.com/" },
    { url: paidGlobe, referrer: "https://www.google.com/" },
    { url: paidBall, referrer: "https://www.google.com/" },
    { url: paidBallTranslated, referrer: "https://www.google.com/" },
    { url: directBall, referrer: "" },
  ]);
  const { form, message } = formOf(window);
  const original = "Necesito cotizacion de valvulas.";
  message.value = original;
  form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  const block = [
    "",
    "",
    "—— 来源信息 ——",
    "来源：直接访问（付费投放）",
    "首落地页：" + home,
    "当前页面：" + directBall,
  ].join("\n");
  assert.equal(message.value, original + block);
  assert.equal(message.value.includes("来源：自然搜索"), false);
  assert.equal(message.value.includes("...[来源信息截断]"), false);
  assertNoHidden(message.value);
  const hits = await readBeacons(beacons);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].params.get("your-message"), original + block);
  const landing = JSON.parse(hits[0].params.get("LSM_landing"));
  assert.equal(landing.type, "自然搜索");
  assert.equal(landing.urlFull, home);
  const touches = JSON.parse(hits[0].params.get("LSM_touches"));
  assert.ok(touches.some((touch) => String(touch[1]).includes("gclid=test-gclid-ball")));
  assert.ok(touches.some((touch) => String(touch[1]).split("#")[0].split("?")[0] === directBall));
});

test("先自然搜索，之后直接打开并提交：留言来源写成直接访问（自然搜索）", async () => {
  const home = "https://www.floworkvalve.com/";
  const directPage = "https://www.floworkvalve.com/product_category/ball-valve/";
  const { window } = await replayVisits([
    { url: home, referrer: "https://www.google.com/" },
    { url: directPage, referrer: "" },
  ]);
  const { form, message } = formOf(window);
  const original = "Quiero una cotizacion.";
  message.value = original;
  form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  const block = [
    "",
    "",
    "—— 来源信息 ——",
    "来源：直接访问（自然搜索）",
    "首落地页：" + home,
    "当前页面：" + directPage,
  ].join("\n");
  assert.equal(message.value, original + block);
  assert.equal(message.value.includes("来源：自然搜索（www.google.com）"), false);
  assertNoHidden(message.value);
});

test("30 天前的付费点击不会把这次直接提交写成直接访问（付费投放）", async () => {
  const home = "https://www.floworkvalve.com/";
  const paid = "https://www.floworkvalve.com/product_category/ball-valve/?gad_source=1&gclid=test-gclid-old";
  const direct = "https://www.floworkvalve.com/contact/";
  const old = Date.now() - 40 * 864e5;
  const { window } = await boot({
    html: page({ maxlength: "" }),
    url: direct,
    referrer: "",
    storage: {
      lsm_first_landing: JSON.stringify({
        ts: new Date(old).toISOString(),
        ref: "https://www.google.com/",
        urlFull: home,
        type: "自然搜索",
        medium: "www.google.com",
        campaign: "",
        adId: "",
      }),
      lsm_touches: JSON.stringify([
        [old, home, "https://www.google.com/"],
        [old + 60000, paid, "https://www.google.com/"],
      ]),
    },
  });
  const { form, message } = formOf(window);
  const original = "Solo una consulta.";
  message.value = original;
  form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  assert.ok(message.value.includes("\n\n—— 来源信息 ——\n来源：自然搜索（www.google.com）\n"));
  assert.equal(message.value.includes("直接访问（付费投放）"), false);
  assert.ok(message.value.startsWith(original));
  assertNoHidden(message.value);
});
