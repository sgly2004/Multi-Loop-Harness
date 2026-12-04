"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseTaskStatus = parseTaskStatus;
exports.requireHuman = requireHuman;
exports.requireStatus = requireStatus;
exports.isHumanOnlyOperation = isHumanOnlyOperation;
const error_js_1 = require("./error.js");
const types_js_1 = require("./types.js");
const HUMAN_ONLY = new Set([
    'approve', 'return', 'accept', 'resume', 'cancel', 'reopen', 'archive', 'restore', 'delete',
    'force-reclaim', 'move status', 'update comment', 'delete comment', 'rename project label', 'remove project label',
]);
/** Parse a UI/CLI status token into the closed Taskboard vocabulary. */
function parseTaskStatus(value) {
    if (!types_js_1.TASK_STATUSES.includes(value)) {
        throw new error_js_1.TaskboardError(`unknown task status ${value}`, 'TASK_INVALID_INPUT', { status: value });
    }
    return value;
}
/** Assert that an operation carries direct human authority. */
function requireHuman(actor, operation) {
    if (actor.kind !== 'human') {
        throw new error_js_1.TaskboardError(`${operation} requires human authority`, 'TASK_HUMAN_AUTHORITY_REQUIRED', { operation });
    }
}
/** Validate a source status for one intent-specific transition. */
function requireStatus(current, allowed, operation) {
    if (!allowed.includes(current)) {
        throw new error_js_1.TaskboardError(`${operation} cannot move a task from ${current}`, 'TASK_INVALID_TRANSITION', { operation, current, allowed });
    }
}
/** Return whether an operation is reserved for humans. */
function isHumanOnlyOperation(operation) {
    return HUMAN_ONLY.has(operation);
}
