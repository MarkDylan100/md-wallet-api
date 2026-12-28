interface WalletModel {
    id: number
    project_id: number
    /** The project's key for the user, e.g. customer-12 or worker:<uuid> */
    owner: string
    balance: number
    previous_balance: number
    status: 'active' | 'frozen' | 'inactive' | 'disabled'
    created_at: string
    updated_at: string
}

export interface TransactionModel {
    id: number
    project_id: number
    wallet_id: number
    transaction_type: 'debit' | 'credit'
    amount: number
    reference: string
    balance_before: number
    balance_after: number
    note: string | null
    source: string | null
    created_at: string
}

export default WalletModel
