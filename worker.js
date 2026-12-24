
const UNLOCK_AT = "2027-01-01T00:00:00+05:30";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const headers = {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    };

    const reply = (data, status = 200) =>
      new Response(JSON.stringify(data), { status, headers });

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204 });
    }

    if (
      !env.RAZORPAY_KEY_ID ||
      !env.RAZORPAY_KEY_SECRET ||
      !env.PAYMENTS
    ) {
      return reply({ error: "Server configuration is incomplete" }, 500);
    }

    const razorpayAuth = "Basic " + btoa(
      env.RAZORPAY_KEY_ID + ":" + env.RAZORPAY_KEY_SECRET
    );

    try {
      if (url.pathname === "/api/create-order" && request.method === "POST") {
        const body = await request.json();
        const name = String(body.name || "").trim();

        if (!name || name.length > 35) {
          return reply({ error: "Please enter a valid name" }, 400);
        }

        const response = await fetch("https://api.razorpay.com/v1/orders", {
          method: "POST",
          headers: {
            "Authorization": razorpayAuth,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            amount: 9900,
            currency: "INR",
            receipt: "SECRET2027-" + crypto.randomUUID(),
            notes: { customer_name: name }
          })
        });

        const order = await response.json();

        if (!response.ok) {
          return reply({ error: "Could not create payment order" }, 502);
        }

        return reply({
          id: order.id,
          keyId: env.RAZORPAY_KEY_ID
        });
      }

      if (url.pathname === "/api/verify-payment" && request.method === "POST") {
        const data = await request.json();

        const orderId = String(data.razorpay_order_id || "");
        const paymentId = String(data.razorpay_payment_id || "");
        const signature = String(data.razorpay_signature || "");
        const name = String(data.name || "").trim();

        if (!orderId || !paymentId || !signature || !name || name.length > 35) {
          return reply({ error: "Missing payment details" }, 400);
        }

        const hmacKey = await crypto.subtle.importKey(
          "raw",
          new TextEncoder().encode(env.RAZORPAY_KEY_SECRET),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"]
        );

        const signed = await crypto.subtle.sign(
          "HMAC",
          hmacKey,
          new TextEncoder().encode(orderId + "|" + paymentId)
        );

        const expected = Array.from(new Uint8Array(signed))
          .map(b => b.toString(16).padStart(2, "0"))
          .join("");

        if (!/^[a-fA-F0-9]{64}$/.test(signature)) {
          return reply({ error: "Invalid payment signature" }, 400);
        }

        let difference = 0;
        for (let i = 0; i < 64; i++) {
          difference |= expected.charCodeAt(i) ^
            signature.toLowerCase().charCodeAt(i);
        }

        if (difference !== 0) {
          return reply({ error: "Invalid payment signature" }, 400);
        }

        const orderResponse = await fetch(
          "https://api.razorpay.com/v1/orders/" + encodeURIComponent(orderId),
          { headers: { "Authorization": razorpayAuth } }
        );

        const order = await orderResponse.json();

        if (
          !orderResponse.ok ||
          order.amount !== 9900 ||
          order.currency !== "INR" ||
          String(order.notes?.customer_name || "").trim() !== name
        ) {
          return reply({ error: "Invalid order details" }, 400);
        }

        const paymentResponse = await fetch(
          "https://api.razorpay.com/v1/payments/" + encodeURIComponent(paymentId),
          { headers: { "Authorization": razorpayAuth } }
        );

        const payment = await paymentResponse.json();

        if (
          !paymentResponse.ok ||
          payment.order_id !== orderId ||
          payment.amount !== 9900 ||
          payment.currency !== "INR" ||
          payment.status !== "captured"
        ) {
          return reply({ error: "Payment could not be verified" }, 400);
        }

        const existingToken = await env.PAYMENTS.get("payment:" + paymentId);

        if (existingToken) {
          return reply({
            success: true,
            accessToken: existingToken,
            unlockAt: UNLOCK_AT
          });
        }

        const accessToken = crypto.randomUUID() + "-" + crypto.randomUUID();

        const record = {
          name,
          orderId,
          paymentId,
          verifiedAt: new Date().toISOString(),
          unlockAt: UNLOCK_AT
        };

        await env.PAYMENTS.put("access:" + accessToken, JSON.stringify(record));
        await env.PAYMENTS.put("payment:" + paymentId, accessToken);

        return reply({
          success: true,
          accessToken,
          unlockAt: UNLOCK_AT
        });
      }

      if (url.pathname === "/api/access" && request.method === "GET") {
        const token = (request.headers.get("Authorization") || "")
          .replace(/^Bearer\s+/i, "")
          .trim();

        if (!/^[a-f0-9-]{70,80}$/i.test(token)) {
          return reply({ error: "Invalid access token" }, 401);
        }

        const saved = await env.PAYMENTS.get("access:" + token);

        if (!saved) {
          return reply({ error: "Access not found" }, 403);
        }

        const record = JSON.parse(saved);
        const unlocked = Date.now() >= Date.parse(record.unlockAt);

        return reply({
          success: true,
          unlocked,
          name: unlocked ? record.name : "",
          unlockAt: record.unlockAt
        });
      }

      return reply({ error: "Not found" }, 404);

    } catch (error) {
      return reply({ error: "Server error. Please try again." }, 500);
    }
  }
};
