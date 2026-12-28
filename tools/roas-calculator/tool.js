"use strict";

// Calculator models are also used by the independent checks in test_tools.py.
const paymentRates = [{"id": "stripe", "name": "Stripe", "us": 2.9, "int": 4.4, "fixed": 0.3, "monthly": 0, "url": "https://stripe.com/payments/pricing"}, {"id": "paypal", "name": "PayPal Checkout", "us": 3.49, "int": 4.99, "fixed": 0.49, "monthly": 0, "url": "https://www.paypal.com/us/business/paypal-business-fees"}, {"id": "square", "name": "Square Free plan", "us": 3.3, "int": 4.8, "fixed": 0.3, "monthly": 0, "url": "https://squareup.com/help/us/en/article/5068-what-are-square-s-fees"}, {"id": "airwallex", "name": "Airwallex", "us": 2.8, "int": 4.3, "fixed": 0.3, "monthly": 29, "url": "https://www.airwallex.com/en-us/pricing"}];
const rateDate = "2026-12-24";
const rateDays = 120;

function cents(value) {
  // Retain the source calculator's cent rounding for both fees and payouts.
  return Math.round((value + Math.max(1e-9, Math.abs(value) * 1e-14)) * 100) / 100;
}

function paymentCost(amount, percent, fixed, payments = 0, monthlyFee = 0) {
  const fee = cents(amount * percent / 100 + fixed);
  return payments ? cents(fee * payments + monthlyFee) : fee;
}

function paymentRate(id) {
  return paymentRates.find(rate => rate.id === id);
}

function calculatePayment({ amount, percent, fixed, payments = 0, card = "us" }) {
  const fee = paymentCost(amount, percent, fixed);
  const gross = cents(amount * (payments || 1));
  const monthFee = payments ? paymentCost(amount, percent, fixed, payments) : null;
  const comparisons = paymentRates
    .filter(rate => payments > 0 || !rate.monthly)
    .map(rate => ({ id: rate.id, fee: paymentCost(amount, rate[card], rate.fixed, payments, rate.monthly) }))
    .sort((a, b) => a.fee - b.fee || paymentRate(a.id).monthly - paymentRate(b.id).monthly);
  return {
    fee, gross, monthFee, net: cents(amount - fee), feeShare: fee / amount * 100,
    yearFee: payments ? cents(fee * payments * 12) : null, comparisons,
  };
}

function calculateRoas({ spend, revenue, margin = null, extra = 0 }) {
  const roas = revenue / spend;
  if (margin === null || margin === 0) return { roas, breakEven: null, sensitivity: [] };
  const fraction = margin / 100;
  const leftAfterAds = revenue * fraction - spend;
  const left = leftAfterAds - extra;
  const breakEven = extra ? (spend + extra) / (fraction * spend) : 1 / fraction;
  const revenueNeeded = (spend + extra) / fraction;
  const room = 1 - breakEven / roas;
  // Round the fall down and the rise up. Ignore floating-point noise at exact tenths.
  const scaledRoom = room * 1000;
  const nearest = Math.round(scaledRoom);
  const roundoff = Number.EPSILON * 4000 * Math.max(1, Math.abs(room));
  const headroom = roas ? Math.floor(Math.abs(scaledRoom - nearest) <= roundoff ? nearest : scaledRoom) / 10 : null;
  const sensitivity = [-20, -10, 10, 20].map(change => {
    const shifted = revenue * (1 + change / 100);
    return { change, roas: shifted / spend, left: shifted * fraction - spend - extra };
  });
  return { roas, breakEven, left, leftAfterAds, room, headroom, revenueNeeded, sensitivity };
}

function parseNumber(raw, grouping = false) {
  let text = raw.trim();
  if (!text) return null;
  if (grouping) {
    // Whitespace groups, or a grouping symbol followed by a different decimal symbol.
    if (/^-?\d{1,3}(?:[\s'’]\d{3})+(?:[.,]\d+)?$/.test(text)) text = text.replace(/[\s'’]/g, "");
    if (/^-?\d{1,3}(?:,\d{3})+\.\d+$/.test(text) || /^-?\d{1,3}(?:,\d{3}){2,}$/.test(text) || /^-?[1-9]\d{0,2},\d{3}$/.test(text)) text = text.replace(/,/g, "");
    else if (/^-?\d{1,3}(?:\.\d{3})+,\d+$/.test(text) || /^-?\d{1,3}(?:\.\d{3}){2,}$/.test(text)) text = text.replace(/\./g, "");
  }
  if (!/^-?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(text)) return NaN;
  const value = Number(text.replace(",", "."));
  return Number.isFinite(value) ? value : NaN;
}

const locale = "en-US";
const compact = new Intl.NumberFormat(locale, { notation: "scientific", maximumSignificantDigits: 4 });

function figure(value, places = 2, minimum = 0) {
  if (Math.abs(value) >= 1e13 || (value !== 0 && Math.abs(value) < 0.5 * 10 ** -places)) return compact.format(value);
  return value.toLocaleString(locale, { maximumFractionDigits: places, minimumFractionDigits: minimum });
}

function money(value, symbol = "$", centsRequired = true) {
  const minimum = centsRequired || Math.abs(value) % 1 ? 2 : 0;
  return (value < 0 ? "−" : "") + symbol + figure(Math.abs(value), 2, minimum);
}

function ratio(value) {
  return figure(value, 2, 2) + "×";
}

function signed(value, symbol) {
  return (value >= 0 ? "+" : "") + money(value, symbol, false);
}

function ratioLabels(current, target) {
  if (target !== null && current !== target && ratio(current) === ratio(target)) {
    const precise = value => value.toLocaleString(locale, { maximumSignificantDigits: 17 }) + "×";
    return [precise(current), precise(target)];
  }
  return [ratio(current), target === null ? "" : ratio(target)];
}

function domainTop(value) {
  if (value >= 1e16) return value;
  const step = 10 ** Math.floor(Math.log10(Math.max(1, value)));
  return Math.ceil(value / step) * step;
}

function element(tag, value = "", className = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = value;
  return node;
}

function axis(labels) {
  const node = element("div", "", "axis");
  node.setAttribute("aria-hidden", "true");
  node.append(...labels.map(label => element("span", label)));
  return node;
}

function table(headers, rows, scroll = false) {
  const node = element("table", "", "result-table");
  const headings = node.createTHead().insertRow();
  for (const header of headers) {
    const cell = element("th", header);
    cell.scope = "col";
    headings.append(cell);
  }
  const body = node.createTBody();
  for (const [label, ...values] of rows) {
    const row = body.insertRow();
    const header = element("th", label);
    header.scope = "row";
    row.append(header);
    for (const value of values) {
      const cell = row.insertCell();
      cell.append(value instanceof Node ? value : String(value));
    }
  }
  if (!scroll) return node;
  const scroller = element("div", "", "table-scroll");
  scroller.tabIndex = 0;
  scroller.append(node);
  return scroller;
}

function printContent(sheet, inputs, outputs, notes, comparison) {
  const fragment = document.createDocumentFragment();
  for (const [heading, rows] of [["Your figures", inputs], ["Result", outputs]]) {
    if (!rows.length) continue;
    const list = element("dl");
    for (const [label, value] of rows) list.append(element("dt", label), element("dd", value));
    fragment.append(element("h2", heading), list);
  }
  if (comparison) fragment.append(element("h2", comparison.title), table(comparison.headers, comparison.rows));
  for (const note of notes) fragment.append(element("p", note));
  sheet.replaceChildren(fragment);
}

function copyText(text, feedback) {
  function fallback() {
    const previous = document.activeElement;
    const input = element("textarea");
    input.value = text;
    input.readOnly = true;
    input.setAttribute("aria-label", "Text to copy");
    feedback.after(input);
    input.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch { /* The selected text stays available. */ }
    if (copied) {
      input.remove();
      previous?.focus();
      feedback.textContent = "Copied to clipboard.";
    } else {
      feedback.textContent = "Copy the selected text.";
      feedback.append(input);
    }
    feedback.hidden = false;
  }
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      feedback.textContent = "Copied to clipboard.";
      feedback.hidden = false;
    }, fallback);
  } else fallback();
}

function downloadCsv(headers, rows) {
  const lines = [headers, ...rows].map(row => row.map(value => '"' + String(value).replaceAll('"', '""') + '"').join(","));
  const file = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(file);
  const link = element("a");
  link.href = url;
  link.download = "roas-scenarios.csv";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setupNavigation() {
  const nav = document.querySelector(".snav:not(:has(script))");
  if (!nav) return;
  const menu = nav.querySelector(".snav-menu");
  const more = nav.querySelector(".snav-meer > button");
  const list = document.getElementById(more.getAttribute("aria-controls"));
  function openMenu(open) {
    nav.classList.toggle("open", open);
    menu.setAttribute("aria-expanded", String(open));
  }
  function openMore(open) {
    list.hidden = !open;
    more.setAttribute("aria-expanded", String(open));
  }
  menu.addEventListener("click", () => {
    openMenu(!nav.classList.contains("open"));
    if (!nav.classList.contains("open")) openMore(false);
  });
  more.addEventListener("click", () => openMore(list.hidden));
  nav.addEventListener("click", event => {
    const link = event.target.closest("a[data-snav]");
    if (link && typeof window.gtag === "function") {
      window.gtag("event", "nav_click_" + link.dataset.snav, {
        link_url: link.href, nav_plek: nav.classList.contains("open") ? "menu" : "balk",
      });
    }
  });
  document.addEventListener("click", event => {
    if (!nav.contains(event.target)) {
      openMore(false);
      openMenu(false);
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (!list.hidden) {
      openMore(false);
      more.focus();
    } else if (nav.classList.contains("open")) {
      openMenu(false);
      menu.focus();
    }
  });
}

// Shared form, hash state, actions and validation. Adapters only own their calculation and presentation.
function setupCalculator(root) {
  const $ = selector => root.querySelector(selector);
  const fields = [...$("[data-controls]").querySelectorAll("input, select")];
  const field = Object.fromEntries(fields.map(node => [node.name, node]));
  const snapshot = () => Object.fromEntries(fields.map(node => [node.name, node.value]));
  const defaults = snapshot();
  const feedback = $("[data-feedback]");
  const sheet = $("[data-print]");
  const primary = $("[data-primary]");
  const secondary = $("[data-secondary]");
  const result = $("[data-result]");
  const issues = new Map();
  const adapter = (root.dataset.calculator === "payment" ? paymentAdapter : roasAdapter)({ $, field, snapshot, apply, defaults });
  let activeReport;

  for (const node of fields.filter(node => node.hasAttribute("data-number"))) {
    const error = element("p", "", "field-error");
    error.id = node.id + "-error";
    error.hidden = true;
    node.parentElement.append(error);
    issues.set(node, { error, describedBy: node.getAttribute("aria-describedby") || "" });
  }

  function apply(values) {
    for (const node of fields) {
      const value = values[node.name];
      if (typeof value !== "string" || value.length > 420) continue;
      if (node.tagName === "SELECT" && !Array.from(node.options).some(option => option.value === value)) continue;
      node.value = value;
    }
  }

  function errorAt(node, message) {
    const { error, describedBy } = issues.get(node);
    if (message) {
      error.textContent = message;
      error.hidden = false;
      node.setAttribute("aria-invalid", "true");
      node.setAttribute("aria-describedby", [describedBy, error.id].filter(Boolean).join(" "));
    } else {
      error.hidden = true;
      error.textContent = "";
      node.removeAttribute("aria-invalid");
      if (describedBy) node.setAttribute("aria-describedby", describedBy);
      else node.removeAttribute("aria-describedby");
    }
  }

  function check(node, value) {
    if (value === null) return node.hasAttribute("data-optional") ? "" : "Enter a value.";
    if (!Number.isFinite(value)) return "Enter a number using a decimal point or comma.";
    if (value < 0) return "Enter zero or a positive number.";
    if (value === 0 && node.hasAttribute("data-positive")) return "Enter a value above zero.";
    if (node.hasAttribute("data-integer") && !Number.isInteger(value)) return "Enter a whole number.";
    if (node.dataset.max && value > Number(node.dataset.max)) return "Maximum " + Number(node.dataset.max).toLocaleString(locale) + ".";
    return "";
  }

  function validated(raw, mark = false) {
    let valid = true;
    const values = { ...raw };
    for (const [node] of issues) {
      const value = parseNumber(raw[node.name] ?? "", adapter.grouping);
      const error = check(node, value);
      if (mark) errorAt(node, error);
      if (error) valid = false;
      values[node.name] = value;
    }
    if (!valid) return null;
    const model = adapter.calculate(values);
    const badField = adapter.overflow(values, model);
    if (badField) {
      if (mark) errorAt(field[badField], "These figures produce a result outside the supported range.");
      return null;
    }
    return { values, model, raw };
  }

  function syncReport(updateAddress = true) {
    const raw = snapshot();
    activeReport = validated(raw, true);
    result.hidden = !activeReport;
    let reading = { primary: "—", side: "", value: "" };
    if (activeReport) reading = adapter.render(activeReport);
    else adapter.clearResult?.();
    const sideLabel = reading.side || "Edit the highlighted fields";
    if (primary.textContent !== reading.primary) primary.textContent = reading.primary;
    primary.classList.toggle("is-long", reading.primary.length > 10);
    if (secondary.firstElementChild.textContent !== sideLabel || secondary.lastElementChild.textContent !== reading.value) {
      secondary.replaceChildren(element("span", sideLabel), element("strong", reading.value));
    }
    adapter.update?.(raw, validated);
    const report = adapter.report(activeReport);
    printContent(sheet, report.inputs, report.outputs, report.notes, report.comparison);
    for (const button of root.querySelectorAll("[data-action]")) {
      if (button.dataset.action === "save") button.disabled = !activeReport || adapter.savedFull();
      if (["print", "csv", "copy"].includes(button.dataset.action)) button.disabled = !report.outputs.length && !report.comparison;
    }
    feedback.hidden = true;
    if (updateAddress) history.replaceState(null, "", shareUrl());
  }

  function shareUrl() {
    const url = new URL(location.href);
    const values = new URLSearchParams({ v: "1", ...snapshot() });
    adapter.writeHash?.(values);
    url.hash = values.toString();
    return url.href;
  }

  function restoreHash() {
    const hash = new URLSearchParams(location.hash.slice(1));
    apply(defaults);
    if (hash.get("v") === "1") {
      apply(Object.fromEntries(hash));
      adapter.readHash?.(hash);
      const advanced = $(".advanced");
      if (advanced) advanced.open = Boolean(field.extra.value || field.currency.value);
    } else adapter.reset?.();
    syncReport(false);
  }

  root.addEventListener("input", event => {
    const node = event.target;
    if (!fields.includes(node)) return;
    adapter.edit?.(node.name);
    syncReport();
  });

  root.addEventListener("click", event => {
    const control = event.target.closest("button");
    if (!control || !root.contains(control)) return;
    switch (control.dataset.action) {
      case "reset":
        apply(defaults);
        adapter.reset?.();
        syncReport();
        return;
      case "share":
        copyText(shareUrl(), feedback);
        return;
      case "print":
        window.print();
        return;
      case "copy": {
        const report = adapter.report(activeReport);
        const pairs = [...report.inputs, ...report.outputs].map(([key, value]) => key + ": " + value);
        const compare = report.comparison ? [report.comparison.headers, ...report.comparison.rows].map(row => row.join(" | ")) : [];
        copyText([document.querySelector("h1").textContent, ...pairs, ...compare, shareUrl()].join("\n"), feedback);
        return;
      }
      case "csv": {
        const { headers, rows } = adapter.report(activeReport).comparison;
        downloadCsv(headers, rows);
        return;
      }
      default:
        if (adapter.action?.(control, activeReport)) syncReport();
    }
  });

  window.addEventListener("hashchange", () => {
    if (!location.hash || new URLSearchParams(location.hash.slice(1)).get("v") === "1") restoreHash();
  });
  $("[data-controls]").disabled = false;
  restoreHash();
}

function paymentAdapter({ $, field, apply }) {
  const ratesFresh = Date.now() - Date.parse(rateDate) <= rateDays * 864e5;
  const chart = $("[data-chart]");
  const partner = $("#pf-partner");
  const saved = [];
  const scope = "Prices read on 24 December 2026. Currency conversion and chargebacks come on top.";

  function rowBar(name, fee, net, gross, top, selected) {
    const row = element("div", "", selected ? "bar-row is-current" : "bar-row");
    const label = element("div", "", "bar-label");
    const title = element("strong", name);
    if (selected) title.append(element("small", " Selected"));
    const payout = net < 0 ? "Net " + money(net) : "Keep " + money(net);
    label.append(title, element("span", payout + " · Fee " + money(fee)));
    const track = element("div", "", "bar-track");
    track.setAttribute("aria-hidden", "true");
    for (const [kind, value] of [["keep", Math.max(0, net)], ["fee", fee]]) {
      const segment = element("i", "", kind);
      segment.style.width = value / (top || 1) * 100 + "%";
      track.append(segment);
    }
    if (top > gross) {
      const limit = element("i", "", "gross-limit");
      limit.style.left = gross / top * 100 + "%";
      track.append(limit);
    }
    row.append(label, track);
    return row;
  }

  function recommend(values, model) {
    const target = $("[data-comparison]");
    target.hidden = !ratesFresh;
    partner.hidden = true;
    if (!ratesFresh) return;
    const winner = model.comparisons[0];
    const currentCost = model.monthFee ?? model.fee;
    const chosen = paymentRate(values.processor);
    const best = paymentRate(winner.id);
    const basis = values.payments ? " a month" : " per payment";
    target.replaceChildren();
    if (currentCost <= winner.fee) {
      const text = chosen ? chosen.name + " is already the lowest here." :
        "Your rate is " + (currentCost < winner.fee ? "lower than" : "as low as") + " the lowest list price we compare.";
      target.append(element("strong", text));
      return;
    }
    target.append(element("strong", best.name + " takes " + money(cents(currentCost - winner.fee)) + " less" + basis + "."));
    const total = " " + best.name + " takes " + money(winner.fee) + basis;
    if (best.monthly) {
      target.append(total + ", including its $29 monthly fee. The $29 is waived while you hold $10,000 with them.");
      partner.hidden = false;
    } else {
      const link = element("a", "Check the " + best.name + " price page");
      link.href = best.url;
      link.target = "_blank";
      link.rel = "nofollow noopener";
      target.append(total + ". ", link);
    }
  }

  function inputRows({ values }) {
    return [
      ["Transaction amount", money(values.amount)], ["Customer’s card", values.card === "us" ? "US card" : "Non-US card"],
      ["Processor", paymentRate(values.processor)?.name || "Custom"],
      ["Rate", figure(values.percent, 8) + "% + " + money(values.fixed)],
      ["Payments a month", values.payments ? figure(values.payments) : "—"],
    ];
  }

  function outputRows({ model }) {
    const output = [["You receive", money(model.net)], ["Fee per payment", money(model.fee)], ["Share lost to fees", figure(model.feeShare, 1) + "%"]];
    if (model.monthFee !== null) output.push(["Fees a month", money(model.monthFee)], ["Fees a year", money(model.yearFee)]);
    return output;
  }

  function savedRows() {
    const pairs = saved.map(report => [...inputRows(report), ...outputRows(report)]);
    const labels = pairs.reduce((set, rows) => new Set([...set, ...rows.map(([key]) => key)]), new Set());
    return {
      headers: ["Metric", ...saved.map((_, index) => "Scenario " + (index + 1))],
      rows: [...labels].map(label => [label, ...pairs.map(rows => rows.find(([key]) => key === label)?.[1] ?? "—")]),
      title: "Saved scenarios",
    };
  }

  return {
    grouping: true,
    calculate: calculatePayment,
    overflow: (_, model) => !Number.isFinite(model.feeShare) || !Number.isFinite(model.yearFee ?? 0) ? "fixed" : null,
    readHash(params) {
      const rate = paymentRate(field.processor.value);
      if (!rate) return;
      if (!params.has("percent")) field.percent.value = rate[field.card.value];
      if (!params.has("fixed")) field.fixed.value = rate.fixed.toFixed(2);
      if (parseNumber(field.percent.value) !== rate[field.card.value] || parseNumber(field.fixed.value) !== rate.fixed) field.processor.value = "custom";
    },
    edit(name) {
      const rate = paymentRate(field.processor.value);
      if (!rate) return;
      if (name === "processor" || name === "card") {
        field.percent.value = rate[field.card.value];
        field.fixed.value = rate.fixed.toFixed(2);
      } else if (name === "percent" || name === "fixed") {
        if (parseNumber(field.percent.value) !== rate[field.card.value] || parseNumber(field.fixed.value) !== rate.fixed) field.processor.value = "custom";
      }
    },
    clearResult() { partner.hidden = true; },
    render({ values, model }) {
      const { gross, net, fee, monthFee, yearFee, feeShare, comparisons } = model;
      const name = paymentRate(values.processor)?.name || "Custom";
      const chosenFee = monthFee ?? fee;
      const chosenNet = monthFee === null ? net : cents(gross - chosenFee);
      const other = ratesFresh ? comparisons.filter(row => row.id !== values.processor) : [];
      const top = Math.max(gross, Math.max(0, chosenNet) + chosenFee, ...other.map(row => Math.max(gross, row.fee)));
      $("[data-chart-title]").textContent = "Where the " + money(gross) + " goes";
      $("[data-chart-unit]").textContent = monthFee === null ? "Per payment" : "Per month";
      chart.replaceChildren(rowBar(name, chosenFee, chosenNet, gross, top, true));
      for (const row of other) chart.append(rowBar(paymentRate(row.id).name, row.fee, cents(gross - row.fee), gross, top, false));
      chart.append(axis([money(0, "$", false), money(top / 2, "$", false), money(top, "$", false)]));
      const basis = (values.card === "us" ? "US" : "Non-US") + " card. " + figure(feeShare, 1) + "% of each payment goes to fees.";
      const note = top > gross ? " The vertical mark shows the amount paid (" + money(gross) + "). Fees past it exceed that amount." : "";
      $("[data-chart-note]").textContent = basis + note;
      const monthly = $("[data-monthly]");
      monthly.hidden = monthFee === null;
      monthly.textContent = monthFee === null ? "" : "At " + figure(values.payments) + " payments: " + money(monthFee) + " a month · " + money(yearFee) + " a year in fees.";
      recommend(values, model);
      return { primary: money(net), side: "Fee per payment", value: money(fee) };
    },
    action(button, active) {
      if (button.dataset.action === "save" && active && saved.length < 3) saved.push(active);
      else if (button.dataset.action === "load") {
        apply(saved[Number(button.dataset.index)].raw);
        field.amount.focus();
      } else if (button.dataset.action === "remove") {
        saved.splice(Number(button.dataset.index), 1);
        $("[data-action=save]").disabled = !active;
        $("[data-action=save]").focus();
      } else return false;
      return true;
    },
    update() {
      const area = $("[data-saved]");
      area.hidden = saved.length === 0;
      if (!saved.length) return;
      const { headers, rows, title } = savedRows();
      const controls = saved.map((_, index) => {
        const group = element("div");
        for (const action of ["Load", "Remove"]) {
          const button = element("button", action);
          button.type = "button";
          button.dataset.action = action.toLowerCase();
          button.dataset.index = index;
          button.setAttribute("aria-label", action + " scenario " + (index + 1));
          group.append(button);
        }
        return group;
      });
      area.replaceChildren(element("h2", title, "section-title"), table(headers, [...rows, ["Actions", ...controls]], true));
    },
    savedFull: () => saved.length >= 3,
    report(active) {
      return {
        inputs: active ? inputRows(active) : [],
        outputs: active ? outputRows(active) : [],
        notes: [scope],
        comparison: saved.length ? savedRows() : null,
      };
    },
  };
}

function roasAdapter({ $, field, snapshot, apply, defaults }) {
  const names = ["Current", "Alternative", "My scenario"];
  const keys = ["spend", "revenue", "margin", "extra"];
  const empty = { spend: "", revenue: "", margin: "", extra: "" };
  const slots = [{ ...defaults }, { ...empty }, { ...empty }];
  const buttons = [...$(".scenarios").querySelectorAll("button")];
  const note = "Amounts left after ads are before overheads and any costs your margin figure leaves out.";
  let index = 0;
  let scenarios = [];

  function update(raw, validate) {
    slots[index] = raw;
    scenarios = slots.map(slot => validate({ ...slot, currency: raw.currency }));
    buttons.forEach((button, i) => {
      const current = scenarios[i];
      button.setAttribute("aria-pressed", String(i === index));
      button.querySelector("strong").textContent = current ? ratio(current.model.roas) : keys.some(key => slots[i][key]) ? "—" : "Add";
    });
    $("[data-action=from-current]").hidden = index === 0;
    const area = $("[data-compared]");
    const data = comparison();
    area.hidden = !data || data.headers.length < 3;
    if (!area.hidden) area.replaceChildren(element("h2", data.title, "section-title"), table(data.headers, data.rows, true));
  }

  function comparison() {
    const valid = scenarios.map((scenario, i) => ({ scenario, i })).filter(item => item.scenario);
    if (!valid.length) return null;
    const base = scenarios[0]?.model.left;
    const rows = [
      ["Ad spend", v => money(v.values.spend, v.values.currency, false)],
      ["Revenue from ads", v => money(v.values.revenue, v.values.currency, false)],
      ["Gross margin", v => v.values.margin === null ? "—" : figure(v.values.margin, 8) + "%"],
      ["Other campaign costs", v => v.values.extra ? money(v.values.extra, v.values.currency, false) : "—"],
      ["ROAS", v => ratioLabels(v.model.roas, v.model.breakEven)[0]],
      ["Break-even ROAS", v => ratioLabels(v.model.roas, v.model.breakEven)[1] || "—"],
      ["Left after ads and other costs", v => v.model.left === undefined ? "—" : signed(v.model.left, v.values.currency)],
    ];
    if (base !== undefined && valid.length > 1) {
      rows.push(["Difference vs Current", (v, i) => i === 0 || v.model.left === undefined ? "—" : signed(v.model.left - base, v.values.currency)]);
    }
    return {
      title: "Compare scenarios",
      headers: ["Metric", ...valid.map(({ i }) => names[i])],
      rows: rows.map(([metric, format]) => [metric, ...valid.map(({ scenario, i }) => format(scenario, i))]),
    };
  }

  function draw(model, labels) {
    const scale = $("[data-scale]");
    const key = $("[data-chart-key]");
    const largest = Math.max(1, model.roas, model.breakEven || 0);
    const top = domainTop(largest >= 1e16 ? largest : largest * 1.12);
    const track = element("div", "", "scale-track");
    key.replaceChildren();
    for (const [kind, title, value, text] of [
      ["current", "Your ROAS", model.roas, labels[0]], ["target", "Break-even", model.breakEven, labels[1]],
    ]) {
      if (value === null) continue;
      const point = element("i", "", "scale-" + kind);
      point.style.left = value / top * 100 + "%";
      track.append(point);
      const item = element("li");
      const icon = element("i", "", "point-" + kind);
      icon.setAttribute("aria-hidden", "true");
      item.append(icon, title + " ", element("strong", text));
      key.append(item);
    }
    scale.replaceChildren(track, axis([0, top / 2, top].map(tick => figure(tick) + "×")));
  }

  return {
    grouping: true,
    calculate: values => calculateRoas({ ...values, extra: values.extra ?? 0 }),
    overflow(values, model) {
      if (!Number.isFinite(model.roas) || model.sensitivity.some(point => !Number.isFinite(point.roas))) return "spend";
      if (!Number.isFinite(model.revenueNeeded ?? 0) || !Number.isFinite(model.breakEven ?? 0) || !Number.isFinite(model.headroom ?? 0)) return values.extra ? "extra" : "margin";
      return null;
    },
    update,
    reset() {
      slots.splice(0, slots.length, { ...defaults }, { ...empty }, { ...empty });
      index = 0;
      $(".advanced").open = false;
    },
    action(button) {
      if (button.hasAttribute("data-scenario")) {
        index = Number(button.dataset.scenario);
        apply({ ...slots[index], currency: field.currency.value });
      } else if (button.dataset.action === "clear" || button.dataset.action === "from-current") {
        apply({ ...(button.dataset.action === "clear" ? empty : slots[0]), currency: field.currency.value });
        field.spend.focus();
      } else return false;
      if (field.extra.value) $(".advanced").open = true;
      return true;
    },
    writeHash(params) {
      if (index) params.set("scenario", index);
      slots.forEach((slot, i) => {
        if (i === index) return;
        for (const key of keys) params.set("s" + i + "-" + key, slot[key]);
      });
    },
    readHash(params) {
      const selected = params.get("scenario");
      index = selected === "1" || selected === "2" ? Number(selected) : 0;
      slots.forEach((_, i) => {
        slots[i] = { ...(i === 0 ? defaults : empty) };
        if (i === index) return;
        for (const key of keys) {
          const value = params.get("s" + i + "-" + key);
          if (value !== null && value.length <= 420) slots[i][key] = value;
        }
      });
      slots[index] = snapshot();
    },
    render({ values, model }) {
      const { spend, revenue, currency, extra, margin } = values;
      const { roas, breakEven, left, leftAfterAds, room, revenueNeeded, headroom, sensitivity } = model;
      const [current, target] = ratioLabels(roas, breakEven);
      const amount = value => money(value, currency, false);
      draw(model, [current, target]);
      const below = roas < breakEven;
      const relation = roas === breakEven ? "at" : below ? "below" : "above";
      $("[data-chart-note]").textContent = amount(revenue) + " of revenue from " + amount(spend) + " of ad spend." +
        (target ? " Your ROAS is " + relation + " break-even." : "");
      const context = $("[data-roas-context]");
      const metrics = $("[data-metrics]");
      const sensitivityBlock = $("[data-sensitivity]");
      metrics.hidden = !target;
      sensitivityBlock.hidden = !target;
      if (target) {
        const rows = [
          [extra ? "Left after ads and other costs" : "Gross margin left after ads", signed(left, currency)],
          !roas ? ["Revenue needed to break even", amount(revenueNeeded)] :
            [room >= 0 ? "Revenue could fall before break-even" : "Revenue must rise to break even", figure(Math.abs(headroom), 1) + "%"],
        ];
        metrics.replaceChildren(...rows.map(([key, value]) => {
          const line = element("div");
          line.append(element("dt", key), element("dd", value));
          return line;
        }));
        context.textContent = "At " + figure(margin, 8) + "% gross margin, " + signed(leftAfterAds, currency) +
          " is left after ads" + (extra ? " and " + signed(left, currency) + " after " + amount(extra) + " of other campaign costs" : "") + ". " + note;
        $("[data-sensitivity] ul").replaceChildren(...sensitivity.map(point => {
          const line = element("li", "Revenue " + (point.change > 0 ? "+" : "−") + Math.abs(point.change) + "%");
          line.append(element("strong", ratio(point.roas) + " · " + signed(point.left, currency)));
          return line;
        }));
      } else {
        context.textContent = margin === null ? "Add your gross margin to see the break-even ROAS." :
          "At 0% gross margin no ROAS covers the ad spend.";
      }
      return { primary: current, side: extra && target ? "Break-even incl. other costs" : "Break-even ROAS", value: target || "—" };
    },
    report: () => ({ inputs: [], outputs: [], notes: [note], comparison: comparison() }),
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { calculatePayment, calculateRoas, paymentCost, parseNumber };
}

if (typeof document !== "undefined") {
  setupNavigation();
  const calculator = document.querySelector("[data-calculator]");
  if (calculator) setupCalculator(calculator);
  document.documentElement.classList.add("enhanced");
}

// De uitkomstbalk plakt onder het menu, hoe hoog dat ook is (CEO 28 dec 2026).
(() => {
  const zet = () => {
    const n = document.querySelector("nav.snav");
    const h = n && /sticky|fixed/.test(getComputedStyle(n).position) ? n.getBoundingClientRect().height : 0;
    document.documentElement.style.setProperty("--nav-h", h + "px");
  };
  zet();
  addEventListener("load", zet);
  addEventListener("resize", zet);
})();

document.addEventListener('input',function(e){if(window.__tg||!e.target.closest('.instrument')||typeof window.gtag!=='function')return;window.__tg=1;window.gtag('event','tool_use',{event_label:'roas'});});
