import { PaymentGateway } from '@/gateways/PaymentGateway'
import PaymongoGateway from '@/gateways/paymongo/PaymongoGateway'
import HitpayGateway from '@/gateways/hitpay/HitpayGateway'

/** Every gateway this service can use. Add new ones here (see PaymentGateway.ts). */
const GATEWAYS: PaymentGateway[] = [PaymongoGateway, HitpayGateway]

const byName = new Map(GATEWAYS.map(g => [g.name, g]))

export const gatewayNames = () => GATEWAYS.map(g => g.name)

/** The gateway with this name, or undefined */
export const findGateway = (name: string) => byName.get(name)

/** The gateway with this name; 422 when there is none */
export const gateway = (name: string): PaymentGateway => {
    const found = byName.get(name)
    if (!found) throw { status: 422, message: `Unknown payment gateway ${name}. Available: ${gatewayNames().join(', ')}`, error_code: 'E_UNKNOWN_GATEWAY' }
    return found
}

export type { PaymentGateway } from '@/gateways/PaymentGateway'
