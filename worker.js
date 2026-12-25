const UNLOCK_AT = Date.parse("2027-01-01T00:00:00+05:30");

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

    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || !env.PAYMENTS) {
      return reply({ error: "Server configuration is incomplete" }, 500);
    }

    const auth = "Basic " + btoa(
      env.RAZORPAY_KEY_ID + ":" + env.RAZORPAY_KEY_SECRET
    );

    try {
      if (request.method === "POST" && url.pathname === "/api/create-order") {
        const body = await request.json();
        const name = String(body.name || "").trim();

        if (!name || name.length > 35) {
          return reply({ error: "Please enter a valid name" }, 400);
        }

        const response = await fetch("https://api.razorpay.com/v1/orders", {
          method: "POST",
          headers: {
            "Authorization": auth,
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

      if (request.method === "POST" && url.pathname === "/api/verify-payment") {
        const body = await request.json();

        const orderId = String(body.razorpay_order_id || "");
        const paymentId = String(body.razorpay_payment_id || "");
        const signature = String(body.razorpay_signature || "");
        const name = String(body.name || "").trim();

        if (!orderId || !paymentId || !signature || !name || name.length > 35) {
          return reply({ error: "Missing payment details" }, 400);
        }

        const key = await crypto.subtle.importKey(
          "raw",
          new TextEncoder().encode(env.RAZORPAY_KEY_SECRET),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"]
        );

        const signed = await crypto.subtle.sign(
          "HMAC",
          key,
          new TextEncoder().encode(orderId + "|" + paymentId)
        );

        const expected = Array.from(new Uint8Array(signed))
          .map(b => b.toString(16).padStart(2, "0"))
          .join("");

        if (expected.length !== signature.length) {
          return reply({ error: "Payment verification failed" }, 400);
        }

        let difference = 0;
        for (let i = 0; i < expected.length; i++) {
          difference |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
        }

        if (difference !== 0) {
          return reply({ error: "Payment verification failed" }, 400);
        }

        const paymentResponse = await fetch(
          "https://api.razorpay.com/v1/payments/" + encodeURIComponent(paymentId),
          { headers: { "Authorization": auth } }
        );

        const payment = await paymentResponse.json();

        if (
          !paymentResponse.ok ||
          payment.order_id !== orderId ||
          payment.amount !== 9900 ||
          payment.currency !== "INR" ||
          payment.status !== "captured"
        ) {
          return reply({ error: "Payment is not captured" }, 400);
        }

        const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
        const token = Array.from(tokenBytes)
          .map(b => b.toString(16).padStart(2, "0"))
          .join("");

        await env.PAYMENTS.put(
          "access:" + token,
          JSON.stringify({
            name,
            orderId,
            paymentId,
            verifiedAt: Date.now(),
            unlockAt: UNLOCK_AT
          }),
          { expirationTtl: 31536000 }
        );

        return reply({
          success: true,
          token,
          unlockAt: UNLOCK_AT,
          locked: Date.now() < UNLOCK_AT
        });
      }

      if (request.method === "POST" && url.pathname === "/api/access") {
        const body = await request.json();
        const token = String(body.token || "");

        if (!/^[a-f0-9]{64}$/.test(token)) {
          return reply({ error: "Invalid access token" }, 401);
        }

        const saved = await env.PAYMENTS.get("access:" + token);

        if (!saved) {
          return reply({ error: "Payment record not found" }, 404);
        }

        const record = JSON.parse(saved);
        const locked = Date.now() < record.unlockAt;

        return reply({
          success: true,
          name: locked ? undefined : record.name,
          locked,
          unlockAt: record.unlockAt
        });
      }

      return reply({ error: "Not found" }, 404);

    } catch (error) {
      return reply({ error: "Server error. Please try again." }, 500);
    }
  }
};
