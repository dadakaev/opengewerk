import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  PayloadTooLargeException,
  Post,
  Put,
  Query,
  Req,
  StreamableFile,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common'
import {
  AcceptsBody,
  bodyReads,
  Database,
  FILE_STORE,
  fileRowFor,
  type FileStorage,
  UploadLimits,
} from '@opengewerk/platform-server'
import type { Request } from 'express'

import {
  attachExpenseReceipt,
  createExpense,
  deleteExpense,
  detachExpenseReceipt,
  ExpenseRefused,
  expenseReceiptFile,
  findExpense,
  listExpenses,
  readExpense,
  updateExpense,
} from '../expenses/expenses.js'
import { RequiresPermission } from './authorization.js'
import { CurrentIdentity, type RequestIdentity } from './identity.js'

const largestReceiptBytes = 10_000_000

const receiptMediaTypes = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
] as const

type ReceiptMediaType = (typeof receiptMediaTypes)[number]

const extensionFor: Readonly<Record<ReceiptMediaType, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}

/** Detects PNG, JPEG, WebP or PDF from the actual magic bytes. */
function receiptMediaTypeOf(bytes: Uint8Array): ReceiptMediaType | null {
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png'
  }

  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }

  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }

  if (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return 'application/pdf'
  }

  return null
}

function safeReceiptName(raw: string | undefined, mediaType: ReceiptMediaType): string {
  const cleaned = (raw ?? '')
    .replaceAll('\\', '/')
    .split('/')
    .pop()
    ?.replace(/[\r\n"]/g, '')
    .trim()

  if (cleaned && cleaned.length > 0) {
    return cleaned.slice(0, 160)
  }

  return `beleg.${extensionFor[mediaType]}`
}

/** A refusal of the register as the sentence the form shows under its button. */
async function answered<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof ExpenseRefused) {
      throw new UnprocessableEntityException(error.message)
    }

    throw error
  }
}

/**
 * The register of what the business paid, beside the journal and not part of
 * it: an expense is written here by hand, optionally carries its receipt photo
 * or PDF, and is exported. Read and written by whoever keeps the payments.
 */
@Controller('expenses')
export class ExpensesController {
  constructor(
    private readonly database: Database,
    @Inject(FILE_STORE) private readonly store: FileStorage,
    private readonly limits: UploadLimits,
  ) {}

  @Get()
  @RequiresPermission('payment.read')
  list(@CurrentIdentity() identity: RequestIdentity) {
    return this.database.forTenant(identity, (tx) => listExpenses(tx))
  }

  @Post()
  @RequiresPermission('payment.write')
  create(@CurrentIdentity() identity: RequestIdentity, @Body() body: unknown) {
    return answered(async () => {
      const input = readExpense(body)

      return this.database.forTenant(identity, (tx) =>
        createExpense(tx, identity.tenantId, identity.userId, input),
      )
    })
  }

  @Patch(':id')
  @RequiresPermission('payment.write')
  async change(
    @CurrentIdentity() identity: RequestIdentity,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return answered(async () => {
      const input = readExpense(body)
      const changed = await this.database.forTenant(identity, (tx) =>
        updateExpense(tx, id, input),
      )

      if (!changed) {
        throw new NotFoundException()
      }

      return changed
    })
  }

  @Delete(':id')
  @HttpCode(204)
  @RequiresPermission('payment.write')
  async remove(@CurrentIdentity() identity: RequestIdentity, @Param('id') id: string) {
    const gone = await this.database.forTenant(identity, (tx) => deleteExpense(tx, id))

    if (!gone) {
      throw new NotFoundException()
    }
  }

  @Get(':id/receipt')
  @RequiresPermission('payment.read')
  @Header('Cache-Control', 'private, no-store')
  async receipt(
    @CurrentIdentity() identity: RequestIdentity,
    @Param('id') id: string,
    @Query('download') download?: string,
  ) {
    const file = await this.database.forTenant(identity, (tx) => expenseReceiptFile(tx, id))

    if (!file) {
      throw new NotFoundException()
    }

    const mode = download === '1' ? 'attachment' : 'inline'
    const encoded = encodeURIComponent(file.name)

    return new StreamableFile(Buffer.from(await this.store.get(file.sha256)), {
      type: file.mediaType,
      disposition: `${mode}; filename="${file.name.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encoded}`,
    })
  }

  @Put(':id/receipt')
  @RequiresPermission('payment.write')
  @AcceptsBody(
    receiptMediaTypes,
    'Der Beleg wird als Foto (PNG, JPEG, WebP) oder PDF geschickt.',
  )
  async uploadReceipt(
    @CurrentIdentity() identity: RequestIdentity,
    @Param('id') id: string,
    @Query('name') name: string | undefined,
    @Req() request: Request,
  ) {
    const existing = await this.database.forTenant(identity, (tx) => findExpense(tx, id))

    if (!existing) {
      throw new NotFoundException()
    }

    const body = await bodyReads.read(request, largestReceiptBytes)

    if (body === null || body.byteLength > largestReceiptBytes) {
      throw new PayloadTooLargeException(
        `Der Beleg ist größer als ${String(largestReceiptBytes / 1_000_000)} MB.`,
      )
    }

    if (body.byteLength === 0) {
      throw new UnsupportedMediaTypeException(
        'Der Beleg ist leer. Bitte ein Foto (PNG, JPEG, WebP) oder ein PDF wählen.',
      )
    }

    const bytes = new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
    const mediaType = receiptMediaTypeOf(bytes)

    if (mediaType === null) {
      throw new UnsupportedMediaTypeException(
        'Der Beleg muss ein Foto (PNG, JPEG, WebP) oder ein PDF sein.',
      )
    }

    await this.limits.admit(identity, bytes.byteLength)

    const blob = await this.store.put(bytes)
    const receiptName = safeReceiptName(name, mediaType)

    const updated = await this.database.forTenant(identity, async (tx) => {
      const fileId = await fileRowFor(tx, identity.tenantId, blob, mediaType)

      return attachExpenseReceipt(tx, id, fileId, receiptName)
    })

    if (!updated) {
      throw new NotFoundException()
    }

    return updated
  }

  @Delete(':id/receipt')
  @RequiresPermission('payment.write')
  async removeReceipt(@CurrentIdentity() identity: RequestIdentity, @Param('id') id: string) {
    const updated = await this.database.forTenant(identity, (tx) => detachExpenseReceipt(tx, id))

    if (!updated) {
      throw new NotFoundException()
    }

    return updated
  }
}
