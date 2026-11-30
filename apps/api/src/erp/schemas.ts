import { z } from "zod";

export const id = z.string().uuid();
export const reference = z.string().trim().regex(/^[A-Za-z0-9_.-]{1,64}$/);
export const amount = z.string().regex(/^\d{1,12}(\.\d{1,4})?$/);
const quantity = z.string().regex(/^\d{1,9}(\.\d{1,6})?$/).refine(value => /[1-9]/.test(value));
export const scopeInput = z.object({ branchId: id, departmentId: id, warehouseId: id });
export const orderInput = scopeInput.extend({
  number: reference, partyId: id,
  lines: z.array(z.object({ productId: id, quantity, unitPrice: amount }).strict()).min(1).max(30),
}).strict();
export const orderStepInput = z.object({
  orderId: id, number: reference.optional(), vendorReference: reference.optional(), total: amount.optional(),
  direction: z.enum(["purchase", "sale"]).optional(),
}).strict();
export const paymentInput = z.object({ invoiceId: id, reference, amount }).strict();
export const compensationInput = z.object({
  invoiceId: id, paymentId: id.optional(), reference,
  reason: z.string().trim().min(8).max(250),
}).strict();
export const loginInput = z.object({
  email: z.string().email().max(254), password: z.string().min(1).max(128),
}).strict();
const rate = z.string().regex(/^\d{1,3}(\.\d{1,4})?$/).refine(value => Number(value) <= 100);
export const taxPolicyInput = z.object({ taxRate: rate, matchTolerance: rate }).strict();
export const bankInput = z.object({ lines: z.array(z.object({
  bankReference: reference, paymentReference: reference, date: z.iso.date(),
  amount: z.string().regex(/^-?\d{1,12}(\.\d{1,4})?$/),
}).strict()).min(1).max(40) }).strict();
export const documentInput = z.object({
  invoiceId: id, name: z.string().regex(/^[A-Za-z0-9_.-]{1,80}\.pdf$/i),
  content: z.string().max(10924).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();
export const webhookInput = z.object({ organizationId: id, vendorId: id, eventId: id, acceptingOrders: z.boolean() }).strict();
