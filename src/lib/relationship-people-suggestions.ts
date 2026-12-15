/**
 * People the owner writes to, offered on Relationships for the owner to add.
 *
 * Works from stored mail alone, with or without AI: a person qualifies once the owner has
 * written to them, and either they wrote back or the owner wrote to them more than once.
 * Newsletters, lists, no-reply and other automated senders never qualify, nor do the owner's
 * own addresses, people already saved, or people the owner said no to.
 */
export type PersonSuggestion = {
  email: string;
  name: string;
  /** Emails the owner sent them (To or Cc). */
  sent: number;
  /** Emails they sent the owner, counting only personal mail. */
  received: number;
  lastAt: string;
};
