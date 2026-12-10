import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common'
import { Database } from '@opengewerk/platform-server'

import {
  createExpense,
  deleteExpense,
  ExpenseRefused,
  listExpenses,
  readExpense,
  updateExpense,
} from '../expenses/expenses.js'
import { RequiresPermission } from './authorization.js'
import { CurrentIdentity, type RequestIdentity } from './identity.js'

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
 * it: an expense is written here by hand and exported, and the booking comes
 * with the accounting. Read and written by whoever keeps the payments.
 */
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly database: Database) {}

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
}
