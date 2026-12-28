Array.prototype.removeDuplicates = function <T>(): T[] {
    return [...new Set(this)];
};