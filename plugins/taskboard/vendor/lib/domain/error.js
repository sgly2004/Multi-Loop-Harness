"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TaskboardError = void 0;
/** Stable domain error returned across CLI, tool, and RPC boundaries. */
class TaskboardError extends Error {
    code;
    details;
    constructor(message, code, details) {
        super(message);
        this.code = code;
        this.details = details;
        this.name = 'TaskboardError';
    }
}
exports.TaskboardError = TaskboardError;
