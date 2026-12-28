declare global {
    interface String {
        replaceAll(from: string, to: string): string
        hostSlug(): string
    }
}

export {}
