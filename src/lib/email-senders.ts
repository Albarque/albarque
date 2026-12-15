export type MailSender = {
  email: string;
  smtpIdentityId?: string;
  displayName: string;
  isPrimary: boolean;
  isDefault: boolean;
  verified: boolean;
};
export type MailSenderGroup = {
  accountId: string;
  accountEmail: string;
  senders: MailSender[];
  error?: "reconnect" | "unavailable";
};
