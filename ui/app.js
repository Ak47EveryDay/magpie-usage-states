// The page: asks the service for the figures (api/state) and draws them as
// a table, a row an account coloured by its state, in the window's
// language. Everything it is given goes in as text, never as markup.
// Loaded as a plain script after model.js.
(async () => {
  const U = globalThis.UsageStates;
  if (!U) return;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const params = new URLSearchParams(location.search);
  const zh = params.get("lang") === "zh";
  const t = (zhText, enText) => (zh ? zhText : enText);
  const key = document.querySelector('meta[name="usage-states-key"]')?.content ?? "";

  const root = document.documentElement;
  const theme = params.get("theme");
  root.lang = zh ? "zh-CN" : "en";
  root.dataset.theme = theme === "dark" || theme === "light" ? theme : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.title = t("用量状态", "Usage states");
  $("title").textContent = t("用量状态", "Usage states");
  $("refresh").textContent = t("刷新", "Refresh");
  $("loading").textContent = t("正在读取…", "Reading…");
  $("legend").replaceChildren(...[
    ["on", "在用", "At work"],
    ["out", "用尽", "Used up"],
    ["off", "已关闭", "Switched off"],
    ["err", "读不到", "Not read"],
  ].map(([state, zhText, enText]) => el("span", "key " + state, t(zhText, enText))));

  const num = new Intl.NumberFormat(zh ? "zh-CN" : "en");
  const HEADS = { "5 hours": "5 小时", "7 days": "7 天", "1 day": "1 天", Month: "本月" }; // magpie's own names of the lengths
  const UNITS = { credits: "积分" };
  const unit = (u) => (zh ? UNITS[u] : u) || "";
  const opened = new Set(); // the providers whose accounts are unfolded
  let reloaded = 0;

  const pad = (n) => String(n).padStart(2, "0");
  const clock = (at) => `${pad(new Date(at).getHours())}:${pad(new Date(at).getMinutes())}`;
  // resetClock: when a window starts again — in how long, when that is
  // under a day; else its day and time
  const resetClock = (at, now) => {
    const mins = Math.round((at - now) / 60_000);
    if (mins < 24 * 60) {
      return mins < 60 ? zh ? `${Math.max(mins, 1)} 分钟` : `${Math.max(mins, 1)}m`
        : zh ? `${Math.floor(mins / 60)} 小时 ${mins % 60} 分` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
    }
    const d = new Date(at);
    return `${d.getMonth() + 1}-${d.getDate()} ${clock(at)}`;
  };
  const leftWords = (share) => (zh ? `剩 ${share}%` : `${share}% left`);

  // windowText: a window's figure in words, when it has no share
  const windowText = (w) => {
    if (w.unlimited) return t("不限量", "Unlimited");
    if (w.balance != null) return `${num.format(w.balance)} ${unit(w.unit)}`.trim() + t(" 剩", " left");
    return w.display || t("没有读数", "No allowance reported");
  };

  // windowCell: a window's share left, its bar, its count when the vendor
  // gives one, and when it starts again; named when its column doesn't
  // say what it is
  function windowCell({ w, name }, now) {
    const box = el("div", "win");
    const share = U.left(w);
    const text = share == null ? windowText(w) : leftWords(share);
    const figure = el("span", "n", text);
    if (U.alarm(w, now)) figure.classList.add("spent");
    const fig = el("div", "fig");
    fig.append(figure);
    if (name) fig.append(el("span", "wname", name));
    box.append(fig);
    if (share != null) {
      const track = el("div", "track");
      const fill = el("i");
      fill.style.width = share + "%";
      track.append(fill);
      box.append(track);
    }
    const notes = [];
    if (w.amount != null && w.limit > 0) {
      const counted = `${num.format(w.amount)} / ${num.format(w.limit)} ${unit(w.unit)}`.trim();
      notes.push(counted);
      box.append(el("div", "sub", counted));
    }
    if (w.resetsAt) {
      const at = Date.parse(w.resetsAt);
      const when = at > now ? resetClock(at, now) : t("重置时间已过", "Reset time passed");
      const long = at - now >= 24 * 3600_000;
      const said = zh ? (long ? `${when} 重置` : `${when} 后重置`) : long ? `resets ${when}` : `resets in ${when}`;
      notes.push(said);
      box.append(el("div", "sub", said));
    }
    box.title = [w.name, text, ...notes].filter(Boolean).join(" · ");
    return box;
  }

  const shortError = (row) => {
    const message = row.teamError || row.error || "";
    if (row.teamRefused) return t("智谱没接受这个 Key：过期、被删或填错了", "Zhipu refused this key: expired, deleted or mistyped");
    if (/sign in|refused this account/i.test(message)) return t("登录已失效：在 magpie 的供应商页重新登录", "Sign-in refused: sign in to it again in magpie");
    return message.length > 90 ? message.slice(0, 90) + "…" : message || t("没有读到额度", "Allowance unavailable");
  };

  // who: a row's first cell — the provider, or the account under a provider
  // with several — its plan, and what else is to be said of it
  function who(row, state, account) {
    const td = el("td", "sub");
    const id = el("div", "id");
    id.append(el("b", "", account ? row.user : row.name || row.provider));
    if (state === "on" || state === "out") id.append(el("i", "dot"));
    if (row.off) id.append(el("span", "badge off", t("已关闭", "Switched off")));
    td.append(id);
    if (row.plan || row.team || (row.user && !account)) {
      const plan = el("div", "plan");
      if (row.team) {
        const badge = el("span", "badge team", t("团队套餐", "Team plan"));
        const own = (row.magpie?.windows || []).map((w) => `${HEADS[w.name] || w.name} ${Math.round(w.used ?? 0)}%`).join(" · ");
        badge.title = t("按团队的额度接口查询（type=2）。magpie 自己的用量页按个人套餐显示",
          "Asked at the team's quota API (type=2). magpie's own Usage page shows the personal plan") + (own ? "：" + own : "");
        plan.append(badge);
      }
      plan.append(row.plan || "");
      if (row.user && !account) plan.append(el("span", "account", row.user));
      td.append(plan);
    }
    const warn = row.teamError
      ? t("团队额度没读到，下面是 magpie 显示的个人套餐：", "The team's quota wasn't read; magpie's reading of the personal plan follows: ") + row.teamError
      : row.ownError ? t("额度没读到：", "Allowance not read: ") + row.ownError : "";
    if (warn) td.append(el("div", "note", warn));
    return td;
  }

  let last = null;

  // draw: the heading's counts, and the table
  function draw(data) {
    const now = Date.parse(data.now) || Date.now();
    const { columns, more, groups, counts } = U.build(Array.isArray(data.rows) ? data.rows : [], now);
    const span = columns.length + (more ? 1 : 0);
    const total = counts.on + counts.out + counts.off + counts.err;

    $("count").textContent = [
      t(`${total} 个账号`, `${total} accounts`),
      t(`${counts.on} 在用`, `${counts.on} at work`),
      counts.out ? t(`${counts.out} 用尽`, `${counts.out} used up`) : "",
      counts.off ? t(`${counts.off} 已关闭`, `${counts.off} switched off`) : "",
      counts.err ? t(`${counts.err} 读不到`, `${counts.err} not read`) : "",
    ].filter(Boolean).join(" · ");
    $("at").textContent = t("更新于 ", "Updated ") + clock(now);

    const notice = $("notice");
    notice.textContent = data.gateway?.error ? t("连不上 magpie 的网关：", "magpie's gateway didn't answer: ") + data.gateway.error : "";
    notice.hidden = !data.gateway?.error;

    const table = el("table");
    const head = el("tr");
    head.append(el("th", "sub", t("供应商", "Subscription")));
    for (const c of columns) head.append(el("th", "w", HEADS[c.head] || c.head));
    if (more) head.append(el("th", "w", t("其他", "Other")));
    const headRow = el("thead");
    headRow.append(head);
    table.append(headRow);

    const body = el("tbody");
    // bar: a share left, drawn small, for a provider's accounts together
    const bar = (share) => {
      const box = el("div", "win");
      const track = el("div", "track");
      const fill = el("i");
      fill.style.width = share + "%";
      track.append(fill);
      const fig = el("div", "fig");
      fig.append(el("span", "n", leftWords(share)));
      box.append(fig, track);
      return box;
    };
    for (const g of groups) {
      if (g.several) {
        // a provider's accounts are one row, as its worst account, folded
        // until it is clicked
        const open = opened.has(g.provider);
        const tr = el("tr", "group " + g.state);
        const td = el("td", "sub");
        const fold = el("button", "fold");
        fold.type = "button";
        fold.setAttribute("aria-expanded", String(open));
        fold.append(el("span", "chev", open ? "▾" : "▸"), el("b", "", g.name));
        if (g.off) fold.append(el("span", "badge off", t("已关闭", "Switched off")));
        td.append(fold, el("span", "plan", t(`${g.rows.length} 个账号`, `${g.rows.length} accounts`)));
        tr.append(td);
        for (const c of columns) {
          const mean = U.mean(g.rows, c.key);
          const cell = el("td", "w");
          if (mean != null) cell.append(bar(mean));
          tr.append(cell);
        }
        if (more) tr.append(el("td", "w"));
        fold.onclick = () => {
          if (opened.has(g.provider)) opened.delete(g.provider);
          else opened.add(g.provider);
          draw(last);
        };
        body.append(tr);
        if (!open) continue;
      }
      for (const r of g.rows) {
        const { row } = r;
        const tr = el("tr", r.state + (g.several ? " kid" : ""));
        tr.append(who(row, r.state, g.several));
        if (r.state === "err") {
          const message = el("td", "msg", shortError(row));
          message.colSpan = span;
          message.title = row.teamError || row.error || "";
          tr.append(message);
        } else if (row.balance && !r.ws.length) {
          const balance = el("td", "msg", row.balance + t(" 剩", " left"));
          balance.colSpan = span;
          tr.append(balance);
        } else {
          for (const c of columns) {
            const cell = el("td", "w");
            for (const item of r.cols.get(c.key) || []) cell.append(windowCell(item, now));
            tr.append(cell);
          }
          if (more) {
            const cell = el("td", "w");
            for (const item of r.extra) cell.append(windowCell(item, now));
            if (row.balance && r.ws.length) cell.append(el("div", "sub", row.balance + t(" 剩", " left")));
            tr.append(cell);
          }
        }
        body.append(tr);
      }
    }
    if (!groups.length) {
      const message = el("td", "msg", t("没有可显示的额度", "No allowance to show"));
      message.colSpan = 1 + span;
      const empty = el("tr");
      empty.append(message);
      body.append(empty);
    }
    table.append(body);
    const scroller = $("scroller");
    const top = scroller.scrollTop;
    $("table").replaceChildren(table);
    scroller.scrollTop = top;
  }

  let busy = false;
  async function load(refresh = false) {
    if (busy) return;
    busy = true;
    $("refresh").disabled = true;
    try {
      const res = await fetch("api/state" + (refresh ? "?refresh=1" : ""), { headers: { "x-plugin-key": key }, cache: "no-store" });
      if (res.status === 401 && Date.now() - reloaded > 30_000) {
        // the service started again with a key of its own, and this page
        // still holds the old one: ask for the page again
        reloaded = Date.now();
        location.reload();
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      last = await res.json();
      draw(last);
    } catch (err) {
      const notice = $("notice");
      notice.textContent = t("页面的服务没应答：", "The page's service didn't answer: ") + String(err?.message || err);
      notice.hidden = false;
    } finally {
      busy = false;
      $("refresh").disabled = false;
    }
  }

  $("refresh").onclick = () => load(true);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
  setInterval(() => { if (!document.hidden) load(); }, 60_000);
  $("loading").hidden = false;
  await load();
  // the table takes the loading line's place; when nothing was drawn, the
  // line goes and the notice stays
  const loading = $("loading");
  if (loading) loading.hidden = true;
})();
