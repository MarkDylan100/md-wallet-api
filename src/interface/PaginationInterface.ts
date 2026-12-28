export default interface PaginationInterface {
    page: number
    per_page: number
    order_by?: string
    filter?: { [key: string]: string }
    search?: string
}
