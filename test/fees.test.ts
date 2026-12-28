import { test } from 'node:test'
import assert from 'node:assert/strict'
import PaymongoGateway from '@/gateways/paymongo/PaymongoGateway'
import { deductionCents, grossUp, quoteFees } from '@/services/FeeService'

const cents = (n: number) => Math.round(n * 100)

test('PayMongo pricing page example: ₱1,000 by local card leaves ₱950.00', () => {
    const card = PaymongoGateway.methods.find(m => m.id === 'card')!
    const d = deductionCents(100000, card.fee, 0.12)
    assert.equal(d.fee, 4464)  // 3.125% + ₱13.39 = ₱44.64
    assert.equal(d.tax, 536)   // 12% VAT on the fee = ₱5.36
    assert.equal(100000 - d.total, 95000)
})

test('grossed-up charge leaves the asked amount, and a centavo less would not', () => {
    for (const method of PaymongoGateway.methods) {
        for (const amount of [20, 99.99, 100, 500, 1000, 1234.56, 5000, 50000]) {
            const q = grossUp(amount, method.fee, 0.12)
            const charge = cents(q.total)
            const left = charge - deductionCents(charge, method.fee, 0.12).total
            assert.ok(left >= cents(amount), `${method.id} ${amount}: ${q.total} leaves ${left / 100}`)
            const lessLeft = (charge - 1) - deductionCents(charge - 1, method.fee, 0.12).total
            assert.ok(lessLeft < cents(amount), `${method.id} ${amount}: ${q.total} is more than needed`)
            assert.equal(cents(q.fee), charge - cents(amount))
        }
    }
})

test('GCash ₱1,000: charge ₱1,025.61, fee ₱25.61 (₱1,025.60 would leave ₱999.99)', () => {
    const gcash = PaymongoGateway.methods.find(m => m.id === 'gcash')!
    const q = grossUp(1000, gcash.fee, 0.12)
    assert.equal(q.total, 1025.61)
    assert.equal(q.fee, 25.61)
})

test('quote lists every method and flags totals below the gateway minimum', () => {
    const quotes = quoteFees(PaymongoGateway, 15)
    assert.equal(quotes.length, PaymongoGateway.methods.length)
    assert.ok(quotes.find(q => q.method === 'gcash')!.below_minimum)
    assert.ok(!quotes.find(q => q.method === 'card')!.below_minimum) // 15 + card fee ≥ 20
})
