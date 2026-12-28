export type PaymentStatus = 'pending' | 'partial' | 'success' | 'failed' | 'cancelled' | 'refunded' | 'expired'

interface PaymentModel {
    id: number
    project_id: number
    reference: string
    /** Wallet owner the payment belongs to, e.g. customer-12 */
    owner: string | null
    /** topup credits the owner's wallet when paid; anything else (e.g. booking) is only recorded */
    purpose: string
    description: string | null
    /** The gateway's checkout id (e.g. cs_...), or WALLET-<transaction id> */
    payment_reference: string
    checkout_url: string | null
    amount: number
    process_fee: number
    gross_amount: number
    amount_paid: number
    currency: string
    status: PaymentStatus
    payment_method: string | null
    /** The only method the checkout offers when its fee was passed on to the payer */
    checkout_method: string | null
    /** The gateway (e.g. paymongo), or wallet */
    source: string
    success_url: string | null
    cancel_url: string | null
    metadata: Record<string, any> | null
    /** Result of telling the project it was paid: ok | failed */
    callback_status: string | null
    callback_attempts: number
    paid_at: string | null
    created_at: string
    updated_at: string
}

export default PaymentModel
