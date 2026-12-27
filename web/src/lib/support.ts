/**
 * Where people reach whoever runs this site: an e-mail address, or an address that starts with https://.
 * Empty until the owner gives one. While it's empty, nothing about support is shown anywhere.
 */
export const SUPPORT: string = "";

/** The link for it, or null while there's nothing to show. */
export function supportLink(contact = SUPPORT): { href: string; text: string } | null {
  if (/^https:\/\/\S+$/.test(contact)) return { href: contact, text: contact.slice("https://".length).replace(/\/$/, "") };
  if (/^[^\s@:/?]+@[^\s@:/?]+$/.test(contact)) return { href: `mailto:${contact}`, text: contact };
  return null;
}
