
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

    if (request.method !== "POST") {
      return reply({ error: "Method not allowed" }, 405);
    }

    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
      return reply({ error: "Payment configuration is missing" }, 500);
    }

    try {
      if (url.pathname === "/api/create-order") {
        const body = await request.json();
        const name = String(body.name || "").trim();

        if (!name || name.length > 35) {
          return reply({ error: "Please enter a valid name" }, 400);
        }

        const auth = btoa(
          env.RAZORPAY_KEY_ID + ":" + env.RAZORPAY_KEY_SECRET
        );

        const response = await fetch(
          "https://api.razorpay.com/v1/orders",
          {
            method: "POST",
            headers: {
              "Authorization": "Basic " + auth,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              amount: 9900,
              currency: "INR",
              receipt: "SECRET2027-" + crypto.randomUUID(),
              notes: { customer_name: name }
            })
          }
        );

        const order = await response.json();

        if (!response.ok) {
          return reply({ error: "Could not create payment order" }, 502);
        }

        return reply({
          id: order.id,
          keyId: env.RAZORPAY_KEY_ID
        });
      }

      if (url.pathname === "/api/verify-payment") {
        const data = await request.json();

        const orderId = String(data.razorpay_order_id || "");
        const paymentId = String(data.razorpay_payment_id || "");
        const signature = String(data.razorpay_signature || "");

        if (!orderId || !paymentId || !signature) {
          return reply({ success: false, error: "Missing payment details" }, 400);
        }

        const message = orderId + "|" + paymentId;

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
          new TextEncoder().encode(message)
        );

        const expected = Array.from(new Uint8Array(signed))
          .map(b => b.toString(16).padStart(2, "0"))
          .join("");

        if (
          signature.length !== expected.length ||
          !/^[0-9a-f]+$/i.test(signature)
        ) {
          return reply({ success: false, error: "Invalid signature" }, 400);
        }

        let diff = 0;
        for (let i = 0; i < expected.length; i++) {
          diff |= expected.charCodeAt(i) ^ signature.toLowerCase().charCodeAt(i);
        }

        if (diff !== 0) {
          return reply({ success: false, error: "Payment verification failed" }, 400);
        }

        const auth = btoa(
          env.RAZORPAY_KEY_ID + ":" + env.RAZORPAY_KEY_SECRET
        );

        const paymentResponse = await fetch(
          "https://api.razorpay.com/v1/payments/" + encodeURIComponent(paymentId),
          {
            headers: { "Authorization": "Basic " + auth }
          }
        );

        const payment = await paymentResponse.json();

        if (
          !paymentResponse.ok ||
          payment.order_id !== orderId ||
          payment.amount !== 9900 ||
          payment.currency !== "INR" ||
          payment.status !== "captured"
        ) {
          return reply({ success: false, error: "Payment is not captured" }, 400);
        }

        return reply({ success: true });
      }

      return reply({ error: "Not found" }, 404);

    } catch (error) {
      return reply({ error: "Server error. Please try again." }, 500);
    }
  }
};
