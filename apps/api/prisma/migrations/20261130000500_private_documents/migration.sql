CREATE TABLE "PrivateDocument" (
  id uuid PRIMARY KEY,
  "organizationId" uuid NOT NULL REFERENCES "Organization"(id),
  "invoiceId" uuid NOT NULL,
  name text NOT NULL,
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 8192),
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("organizationId","invoiceId") REFERENCES "Invoice" ("organizationId",id)
);
CREATE INDEX "PrivateDocument_invoice" ON "PrivateDocument" ("organizationId","invoiceId","createdAt");
