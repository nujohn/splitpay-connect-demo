#!/usr/bin/env bash
# demo-commands.sh — the on-camera commands for the video's security + idempotency moments.
# Every command delivers a CORRECTLY-signed (or deliberately forged) webhook directly to the running
# server, so the demo is 100% reliable on camera and doesn't depend on the live `stripe listen` stream.
#
# Usage:
#   ./scripts/demo-commands.sh neworder        # create a fresh paid-able order, prints its id
#   ./scripts/demo-commands.sh pay <orderId>   # deliver a signed payment_intent.succeeded -> marks paid
#   ./scripts/demo-commands.sh replay <orderId># deliver the SAME event again -> 'duplicate: true'
#   ./scripts/demo-commands.sh forge <orderId> # deliver a FORGED signature -> 400 rejected
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="http://localhost:4242"
CMD="${1:-}"

case "$CMD" in
  neworder)
    SELLER=$(curl -fsS "$BASE/sellers" | node -e 'process.stdin.once("data",d=>{const s=JSON.parse(d).find(x=>x.chargesEnabled);process.stdout.write(s?s.id:"")})')
    [ -z "$SELLER" ] && { echo "No onboarded seller. Run ./scripts/record-prep.sh first."; exit 1; }
    curl -fsS -X POST "$BASE/orders" -H 'content-type: application/json' \
      -d "{\"sellerId\":\"$SELLER\",\"description\":\"Jasmine Milk Tea\",\"amountSubtotal\":2000,\"amountTax\":188}" \
      | node -e 'process.stdin.once("data",d=>{const o=JSON.parse(d);console.log("orderId:",o.orderId,"| fee: $"+(o.applicationFee/100).toFixed(2)+" on $20.00 subtotal")})'
    ;;

  pay|replay)
    ORDER="${2:?pass an orderId}"
    # Stable event id per order so 'replay' hits the idempotency ledger.
    node --env-file=.env -e '
      const crypto=require("crypto"),http=require("http");
      const secret=process.env.STRIPE_WEBHOOK_SECRET, orderId=process.argv[1];
      const payload=JSON.stringify({id:"evt_demo_"+orderId,object:"event",type:"payment_intent.succeeded",
        data:{object:{id:"pi_demo_"+orderId,object:"payment_intent",latest_charge:null,metadata:{orderId}}}});
      const t=Math.floor(Date.now()/1000), sig=crypto.createHmac("sha256",secret).update(t+"."+payload).digest("hex");
      const req=http.request({host:"localhost",port:4242,path:"/webhooks/stripe",method:"POST",
        headers:{"content-type":"application/json","stripe-signature":"t="+t+",v1="+sig,"content-length":Buffer.byteLength(payload)}},
        r=>{let b="";r.on("data",d=>b+=d);r.on("end",()=>console.log("status:",r.statusCode,"|",b))});
      req.write(payload);req.end();
    ' "$ORDER"
    ;;

  forge)
    ORDER="${2:?pass an orderId}"
    node -e '
      const http=require("http"); const orderId=process.argv[1];
      const payload=JSON.stringify({id:"evt_forged",type:"payment_intent.succeeded",
        data:{object:{metadata:{orderId}}}});
      const req=http.request({host:"localhost",port:4242,path:"/webhooks/stripe",method:"POST",
        headers:{"content-type":"application/json","stripe-signature":"t=123,v1=totally_fake_signature","content-length":Buffer.byteLength(payload)}},
        r=>{let b="";r.on("data",d=>b+=d);r.on("end",()=>console.log("status:",r.statusCode,"|",b.split("\n")[0]))});
      req.write(payload);req.end();
    ' "$ORDER"
    ;;

  *)
    echo "usage: $0 {neworder | pay <orderId> | replay <orderId> | forge <orderId>}"; exit 1;;
esac
