/** A review request that cannot be applied as asked; routes answer it as a client error. */
export class ReviewPacketValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewPacketValidationError";
  }
}
