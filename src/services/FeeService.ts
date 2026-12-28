/**
 * Passing the gateway's fee on to the payer.
 *
 * The gateway takes its fee out of what the payer pays: on a charge G it keeps
 *     fee(G) = (percent/100 × G + fixed), plus tax on that fee (e.g. 12% VAT)
 * so the merchant receives G − fee(G). To receive exactly the amount A, the charge G must be
 * found from A − which is not simply "A + fee(A)", because the fee also grows with the part
 * we add. Solving  G − (1 + tax)(p·G + fixed) = A  for G:
 *
 *     G = (A + (1 + tax) · fixed) / (1 − (1 + tax) · p)          (p = percent / 100)
 *
 * Gateways round the fee and the tax to the centavo, so G is then rounded to the centavo and
 * nudged up a centavo at a time until G − fee(G) ≥ A. Everything is done in centavos (integers).
 */
import { FeeRate, PaymentGateway } from '@/gateways/PaymentGateway'

const toCents = (amount: number) => Math.round(Number(amount) * 100)
const fromCents = (cents: number) => cents / 100

/** What the gateway keeps from a charge of `chargeCents`: its fee and the tax on it, each rounded to the centavo */
export const deductionCents = (chargeCents: number, rate: FeeRate, taxRate: number) => {
    const fee = Math.round(chargeCents * rate.percent / 100 + toCents(rate.fixed))
    const tax = Math.round(fee * taxRate)
    return { fee, tax, total: fee + tax }
}

/**
 * The charge that leaves exactly `amount` (or a centavo more) after the gateway's fee and tax.
 * → { amount, fee (fee + tax, what the payer pays on top), total (what the payer pays), gateway_fee, tax }
 */
export const grossUp = (amount: number, rate: FeeRate, taxRate: number) => {
    const netCents = toCents(amount)
    const p = (1 + taxRate) * rate.percent / 100
    if (p >= 1) throw { status: 500, message: 'Fee rate is 100% or more', error_code: 'E_FEE_RATE' }
    // Start a little below the formula's answer, then take the first centavo amount that is enough
    let charge = Math.max(netCents, Math.floor((netCents + (1 + taxRate) * toCents(rate.fixed)) / (1 - p)) - 2)
    while (charge - deductionCents(charge, rate, taxRate).total < netCents) charge++
    const deducted = deductionCents(charge, rate, taxRate)
    return {
        amount: fromCents(netCents),
        fee: fromCents(charge - netCents),
        total: fromCents(charge),
        gateway_fee: fromCents(deducted.fee),
        tax: fromCents(deducted.tax),
    }
}

/** The fee-inclusive total for each method of the gateway, for showing before the payer chooses */
export const quoteFees = (gateway: PaymentGateway, amount: number) =>
    gateway.methods.map(method => {
        const quote = grossUp(amount, method.fee, gateway.feeTaxRate)
        return { method: method.id, label: method.label, rate: method.fee, ...quote, below_minimum: quote.total < gateway.minAmount }
    })

/** The method's info, or 422 when the gateway does not offer it */
export const methodOf = (gateway: PaymentGateway, id: unknown) => {
    const method = gateway.methods.find(m => m.id === id)
    if (!method) {
        throw { status: 422, message: `Choose a payment method: ${gateway.methods.map(m => m.id).join(', ')}`, error_code: 'E_PAYMENT_METHOD' }
    }
    return method
}
