const ADDRESS_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

export function extractEmailAddresses(value: string): string[] {
  return [
    ...new Set(
      (value.match(ADDRESS_PATTERN) ?? []).map((address) =>
        address.trim().toLowerCase(),
      ),
    ),
  ];
}

export function parseAddressList(value: string): string[] {
  return extractEmailAddresses(value);
}
