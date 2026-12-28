String.prototype.replaceAll = function (from: string, to: string) {
    let newString = this.split(from).join(to);
    return newString
}

String.prototype.hostSlug = function () {
    return 'boilerplate_db' + this.replaceAll('.', '_').replaceAll('-', '_')
}
