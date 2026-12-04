"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AutomationId = exports.WorkflowId = exports.AttachmentId = exports.ActivityId = exports.ClaimId = exports.RelationId = exports.CommentId = exports.TaskId = exports.ProjectId = void 0;
function nonEmpty(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new TypeError(`${label} must be a non-empty string`);
    }
    return value;
}
const ProjectId = (value) => nonEmpty(value, 'project id');
exports.ProjectId = ProjectId;
const TaskId = (value) => nonEmpty(value, 'task id');
exports.TaskId = TaskId;
const CommentId = (value) => nonEmpty(value, 'comment id');
exports.CommentId = CommentId;
const RelationId = (value) => nonEmpty(value, 'relation id');
exports.RelationId = RelationId;
const ClaimId = (value) => nonEmpty(value, 'claim id');
exports.ClaimId = ClaimId;
const ActivityId = (value) => nonEmpty(value, 'activity id');
exports.ActivityId = ActivityId;
const AttachmentId = (value) => nonEmpty(value, 'attachment id');
exports.AttachmentId = AttachmentId;
const WorkflowId = (value) => nonEmpty(value, 'workflow id');
exports.WorkflowId = WorkflowId;
const AutomationId = (value) => nonEmpty(value, 'automation id');
exports.AutomationId = AutomationId;
