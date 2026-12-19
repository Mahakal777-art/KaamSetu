(() => {
  const byId = id => document.getElementById(id);
  let activeOrder = null;
  const csrf = () => {
    const found = document.cookie.split("; ").find(v => v.startsWith("ks_csrf="));
    if (found) return decodeURIComponent(found.slice(8));
    const token = crypto.randomUUID().replace(/-/g, "");
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = "ks_csrf=" + token + "; Path=/; SameSite=Strict" + secure;
    return token;
  };
  async function api(path, options = {}) {
    const response = await fetch(path, { credentials:"same-origin", ...options,
      headers:{ "Content-Type":"application/json", "X-KaamSetu-CSRF":csrf(), ...(options.headers||{}) } });
    const data = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(data.error || "Request failed");
    return data;
  }
  function showMessage(text,kind="info") {
    const node=byId("message");node.textContent=text;node.className="notice notice-"+kind;node.classList.remove("hidden");
  }
  function money(paise) { return "₹"+Math.floor(paise/100)+"."+String(paise%100).padStart(2,"0"); }
  async function loadProducts() {
    const response=await fetch("/api/products",{cache:"no-store"});const data=await response.json();const root=byId("products");root.replaceChildren();
    for(const product of data.products||[]){
      const card=document.createElement("article");card.className="product-card";
      const title=document.createElement("h3");title.textContent=product.name;
      const price=document.createElement("p");price.className="product-price";price.textContent=money(product.price_paise)+(product.type==="subscription"?" / "+product.period_days+" days":"");
      const button=document.createElement("button");button.className="button button-primary";button.textContent="Continue to payment";button.addEventListener("click",()=>createOrder(product,button));
      card.append(title,price,button);root.append(card);
    }
    if(!root.children.length)root.textContent="No paid services are currently available.";
  }
  async function createOrder(product,button) {
    button.disabled=true;button.textContent="Creating order…";
    try {
      const data=await api("/api/orders",{method:"POST",headers:{"Idempotency-Key":crypto.randomUUID()},body:JSON.stringify({productId:product.id})});
      activeOrder=data;sessionStorage.setItem("ks_active_order",data.id);renderOrder(data);byId("message").classList.add("hidden");byId("checkout").classList.remove("hidden");byId("checkout").scrollIntoView({behavior:"smooth",block:"start"});
    }catch(error){showMessage(error.message+(error.message.includes("Authentication")?". Sign in to your KaamSetu account, then retry.":""),"error");}
    finally{button.disabled=false;button.textContent="Continue to payment";}
  }
  function renderOrder(order) {
    byId("order-status").textContent=order.status;byId("amount").textContent=money(order.amountPaise);byId("reference").textContent=order.uniqueRef;byId("expires").textContent=new Date(order.expiresAt*1000).toLocaleString();
    byId("utr-form").classList.toggle("hidden",order.status!=="CREATED");byId("qrcode").replaceChildren();
    const link=byId("upi-link");link.classList.toggle("hidden",!order.payInstructions);
    if(order.payInstructions){
      byId("payee-name").textContent=order.payInstructions.payeeName;byId("payee-vpa").textContent=order.payInstructions.payeeVpa;link.href=order.payInstructions.intent;
      if(window.QRCode)new QRCode(byId("qrcode"),{text:order.payInstructions.qrText,width:232,height:232,correctLevel:QRCode.CorrectLevel.M});
      else byId("qrcode").textContent="QR encoder unavailable. Use the UPI app link.";
    }else{
      byId("payee-name").textContent="—";byId("payee-vpa").textContent="—";
      byId("qrcode").textContent=order.status==="SUBMITTED"?"UTR submitted — awaiting bank verification.":order.status==="APPROVED"?"Payment verified. Service activated.":"This order is no longer payable.";
    }
  }
  byId("utr-form").addEventListener("submit",async event=>{
    event.preventDefault();if(!activeOrder)return;const button=event.submitter;button.disabled=true;
    try{const result=await api("/api/orders/"+activeOrder.id+"/submit-utr",{method:"POST",body:JSON.stringify({utr:byId("utr").value.trim()})});activeOrder.status=result.status;byId("order-status").textContent=result.status;byId("utr-form").classList.add("hidden");showMessage(result.message,"success");}
    catch(error){showMessage(error.message,"error");}finally{button.disabled=false;}
  });
  async function restoreOrder() {
    const id=sessionStorage.getItem("ks_active_order");if(!id)return;
    try{activeOrder=await api("/api/orders/"+id);renderOrder(activeOrder);byId("checkout").classList.remove("hidden");}
    catch(error){if(error.message.includes("not found"))sessionStorage.removeItem("ks_active_order");}
  }
  Promise.all([loadProducts(),restoreOrder()]).catch(error=>showMessage(error.message,"error"));
})();
