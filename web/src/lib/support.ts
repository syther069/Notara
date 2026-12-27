/**
 * Where people reach whoever runs this site, as the owner gave it: e-mail addresses, or addresses that start with https://.
 * With none here, nothing about support is shown anywhere.
 */
export const SUPPORT: string[] = ["sytherrhere12@gmail.com", "https://x.com/Syther069"];

/** Links for them, in this order. One that wouldn't work is left out. */
export const supportLinks = (contacts = SUPPORT) =>
  contacts.flatMap((contact) => {
    if (/^https:\/\/\S+$/.test(contact)) return [{ href: contact, text: contact.slice("https://".length).replace(/\/$/, "") }];
    if (/^[^\s@:/?]+@[^\s@:/?]+$/.test(contact)) return [{ href: `mailto:${contact}`, text: contact }];
    return [];
  });
