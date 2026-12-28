export type WithdrawalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

interface WithdrawalModel {
    id: number
    project_id: number
    reference: string
    wallet_id: number
    owner: string
    amount: number
    method: string
    account_name: string
    account_number: string
    bank_name: string | null
    status: WithdrawalStatus
    pending_owner?: string | null
    payout_reference: string | null
    rejection_reason: string | null
    reviewed_by: string | null
    reviewed_at: string | null
    created_at: string
    updated_at: string
}

export default WithdrawalModel
