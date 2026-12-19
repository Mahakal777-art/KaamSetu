(() => {
  const byId = id => document.getElementById(id);
  let testOrder = null;
  const csrf = () => {
    const found = document.cookie.split("; ").find(v => v.startsWith("ks_csrf="));
    if (found) return decodeURIComponent(found.slice(8));
    const token = crypto.randomUUID().replace(/-/g, "");
    document.cookie = "ks_csrf=" + token + "; Path=/; SameSite=Strict; Secure";
    return token;
  };
  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: "same-origin",
      ...options,
      headers: {
        "Content-Type": "application/json",
        "X-KaamSetu-CSRF": csrf(),
        ...(options.headers || {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Request failed");
    return data;
  }
  function money(paise) {
    return "₹" + Math.floor(paise / 100) + "." + String(paise % 100).padStart(2, "0");
  }
  function cell(row, text) {
    const td = document.createElement("td");
    td.textContent = text ?? "";
    row.append(td);
  }
  function showMessage(node, text, kind = "info") {
    node.textContent = text;
    node.className = "notice notice-" + kind;
    node.classList.remove("hidden");
  }

  async function loadAdminProducts() {
    const root = byId("admin-products");
    root.textContent = "Checking admin access…";
    try {
      const data = await api("/api/admin/products");
      root.replaceChildren();
      const product = (data.products || []).find(item => item.id === "internal-live-test-rupee");
      if (!product) { root.textContent = "Internal test product is not configured."; return; }
      const card = document.createElement("article");
      card.className = "product-card";
      const title = document.createElement("h3"); title.textContent = product.name;
      const price = document.createElement("p"); price.className = "product-price"; price.textContent = money(product.price_paise);
      const button = document.createElement("button"); button.className = "button button-primary"; button.textContent = "Create ₹1 live test order";
      button.addEventListener("click", () => createTestOrder(button));
      card.append(title, price, button);
      root.append(card);
    } catch (error) {
      root.textContent = error.message + ". Sign in with an allowlisted admin Google account.";
    }
  }

  async function createTestOrder(button) {
    button.disabled = true;
    try {
      const order = await api("/api/orders", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ productId: "internal-live-test-rupee" })
      });
      testOrder = order;
      byId("test-checkout").classList.remove("hidden");
      byId("test-amount").textContent = money(order.amountPaise);
      byId("test-payee").textContent = order.payInstructions?.payeeName || "—";
      byId("test-vpa").textContent = order.payInstructions?.payeeVpa || "—";
      byId("test-reference").textContent = order.uniqueRef;
      byId("test-upi-link").href = order.payInstructions?.intent || "#";
      byId("test-qrcode").replaceChildren();
      if (window.QRCode && order.payInstructions) {
        new QRCode(byId("test-qrcode"), {
          text: order.payInstructions.qrText,
          width: 232,
          height: 232,
          correctLevel: QRCode.CorrectLevel.M
        });
      } else {
        byId("test-qrcode").textContent = order.status;
      }
      byId("test-checkout").scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (error) {
      showMessage(byId("test-message"), error.message, "error");
      byId("test-checkout").classList.remove("hidden");
    } finally {
      button.disabled = false;
    }
  }

  byId("test-utr-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (!testOrder) return;
    const button = event.submitter;
    button.disabled = true;
    try {
      const result = await api("/api/orders/" + testOrder.id + "/submit-utr", {
        method: "POST",
        body: JSON.stringify({ utr: byId("test-utr").value.trim() })
      });
      showMessage(byId("test-message"), result.message, "success");
      button.disabled = true;
    } catch (error) {
      showMessage(byId("test-message"), error.message, "error");
      button.disabled = false;
    }
  });

  async function loadOrders() {
    const root = byId("orders");
    root.textContent = "Loading…";
    try {
      const data = await api("/api/admin/orders?status=" + encodeURIComponent(byId("status-filter").value));
      const table = document.createElement("table"), head = document.createElement("tr");
      ["Order / user", "Service", "Amount", "UTR", "Status", "Action"].forEach(value => {
        const th = document.createElement("th"); th.textContent = value; head.append(th);
      });
      const thead = document.createElement("thead"); thead.append(head); table.append(thead);
      const tbody = document.createElement("tbody");
      for (const order of data.orders) {
        const tr = document.createElement("tr");
        cell(tr, order.id + "\n" + order.user_id);
        cell(tr, order.product_name);
        cell(tr, money(order.amount_paise));
        cell(tr, order.utr || "—");
        cell(tr, order.status);
        const td = document.createElement("td");
        if (order.status === "SUBMITTED" || order.status === "EXPIRED") {
          const approve = document.createElement("button");
          approve.className = "button button-primary button-small";
          approve.textContent = "Approve";
          approve.addEventListener("click", async () => {
            const overrideExpired = order.status === "EXPIRED" &&
              confirm("Expired order: confirm the exact bank credit is visible and override within the reconciliation window?");
            if (order.status === "EXPIRED" && !overrideExpired) return;
            if (!confirm("Confirm the exact amount and UTR are visible as a completed credit in the bank/UPI app?")) return;
            await act("/api/admin/orders/" + order.id + "/approve", { overrideExpired });
          });
          td.append(approve);
          if (order.status === "SUBMITTED") {
            const reject = document.createElement("button");
            reject.className = "button button-secondary button-small";
            reject.textContent = "Reject";
            reject.addEventListener("click", async () => {
              const reason = prompt("Reason for rejection (required):");
              if (reason) await act("/api/admin/orders/" + order.id + "/reject", { reason });
            });
            td.append(reject);
          }
        } else if (order.status === "APPROVED") {
          const refund = document.createElement("button");
          refund.className = "button button-secondary button-small";
          refund.textContent = "Record refund";
          refund.addEventListener("click", async () => {
            const reason = prompt("Refund reason (required):");
            if (!reason) return;
            if (!confirm("Confirm you already sent the full refund manually from the bank/UPI app?")) return;
            await act("/api/admin/orders/" + order.id + "/refund", { reason, refund_sent: true });
          });
          td.append(refund);
        } else {
          td.textContent = "—";
        }
        tr.append(td); tbody.append(tr);
      }
      table.append(tbody); root.replaceChildren(table);
      if (!data.orders.length) root.textContent = "No orders in this status.";
    } catch (error) {
      root.textContent = error.message;
    }
  }
  async function act(path, body) {
    try { await api(path, { method: "POST", body: JSON.stringify(body) }); await loadOrders(); }
    catch (error) { alert(error.message); }
  }
  byId("status-filter").addEventListener("change", loadOrders);
  byId("reconcile").addEventListener("click", async () => {
    const file = byId("bank-csv").files[0];
    if (!file) { alert("Choose a CSV file first."); return; }
    if (file.size > 1024 * 1024) { alert("CSV must be 1 MB or smaller."); return; }
    try {
      const result = await api("/api/admin/reconcile", {
        method: "POST",
        body: JSON.stringify({ csv: await file.text() })
      });
      byId("reconcile-output").textContent = JSON.stringify(result, null, 2);
    } catch (error) {
      byId("reconcile-output").textContent = error.message;
    }
  });
  loadAdminProducts();
  loadOrders();
})();
