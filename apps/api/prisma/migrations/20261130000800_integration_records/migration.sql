CREATE TABLE "BankMatch" (
 "organizationId" uuid NOT NULL REFERENCES "Organization"(id),
 "paymentId" uuid NOT NULL,
 "bankReference" text NOT NULL,
 "bankDate" date NOT NULL,
 amount numeric(20,4) NOT NULL CHECK(amount<>0),
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY ("organizationId","bankReference"),
 UNIQUE ("organizationId","paymentId"),
 FOREIGN KEY ("organizationId","paymentId") REFERENCES "Payment"("organizationId",id)
);
CREATE TABLE "VendorWebhookEvent" (
 "organizationId" uuid NOT NULL,
 "vendorId" uuid NOT NULL,
 "eventId" uuid NOT NULL,
 "digest" text NOT NULL,
 payload jsonb NOT NULL,
 "receivedAt" timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY ("organizationId","vendorId","eventId"),
 FOREIGN KEY ("organizationId","vendorId") REFERENCES "Vendor"("organizationId",id)
);
