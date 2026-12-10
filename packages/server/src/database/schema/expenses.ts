import { tenantIsolation, timestamps } from '@opengewerk/platform-server'
import { files, tenantColumn } from '@opengewerk/platform-server/schema'
import { date, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/**
 * An expense the business paid: material, tool, fuel, office, or something
 * else. A register of its own, written by hand, beside the journal; it does
 * not post a booking. `gross_cents` and `vat_rate` are what the entry says,
 * `net_cents` follows from them and is stored so a list never recomputes.
 */
export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...tenantColumn,
    spentOn: date('spent_on').notNull(),
    payee: text('payee').notNull(),
    purpose: text('purpose').notNull(),
    category: text('category').notNull().default('material'),
    netCents: integer('net_cents').notNull(),
    vatRate: integer('vat_rate').notNull().default(20),
    grossCents: integer('gross_cents').notNull(),
    paymentMethod: text('payment_method').notNull().default('bank'),
    note: text('note'),
    receiptFileId: uuid('receipt_file_id').references(() => files.id, { onDelete: 'set null' }),
    receiptName: text('receipt_name'),
    createdBy: text('created_by'),
    ...timestamps,
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    tenantIsolation(table.tenantId),
    index('expenses_day_idx').on(table.tenantId, table.spentOn),
  ],
)
