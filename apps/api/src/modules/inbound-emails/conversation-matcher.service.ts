export function participantEmailsForLead(
  sender: string,
  recipients: string[],
  accountEmail: string,
): string[] {
  return [
    ...new Set([sender, ...recipients].map((email) => email.toLowerCase())),
  ].filter((email) => email !== accountEmail.toLowerCase());
}
