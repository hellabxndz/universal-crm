/** An expected failure whose message is safe and useful to show to the person. */
export class UserError extends Error {}

export class ForbiddenError extends UserError {
  constructor(message = "You don't have permission to do that.") {
    super(message);
  }
}
