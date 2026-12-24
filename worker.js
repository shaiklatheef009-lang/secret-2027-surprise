export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const headers = {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "POST, OPTIONS"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers });
    }

    if (request.method !== "POST") {
      return Response.json(
        { error: "Method not allowed" },
        { status: 405, headers }
      );
    }

    try {
      if (url.pathname === "/api/create-order") {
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
              receipt: "SECRET2027-" + crypto.randomUUID()
            })
          }
        );

        const data = await response.json();

        return Response.json(data, {
          status: response.status,
          headers
        });
      }

      if (url.pathname === "/api/verify-payment") {
        const data = await request.json();

        const message =
          data.razorpay_order_id + "|" +
          data.razorpay_payment_id;

        const key = await crypto.subtle.importKey(
          "raw",
          new TextEncoder().encode(env.RAZORPAY_KEY_SECRET),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"]
        );

        const signature = await crypto.subtle.sign(
          "HMAC",
          key,
          new TextEncoder().encode(message)
        );

        const expected = Array.from(
          new Uint8Array(signature)
        ).map(b => b.toString(16).padStart(2, "0")).join("");

        if (expected !== data.razorpay_signature) {
          return Response.json(
            { success: false },
            { status: 400, headers }
          );
        }

        return Response.json(
          { success: true, message: "Payment verified" },
          { headers }
        );
      }

      return Response.json(
        { error: "Not found" },
        { status: 404, headers }
      );

    } catch (error) {
      return Response.json(
        { error: "Payment processing failed" },
        { status: 500, headers }
      );
    }
  }
};
