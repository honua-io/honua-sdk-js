/**
 * `Intl.NumberFormat` for a `locale` attribute. An invalid tag (for example
 * `en_US`) falls back to the runtime default instead of throwing from a render.
 */
export function localeNumberFormat(locale: string | null, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  try {
    return new Intl.NumberFormat(locale ?? undefined, options);
  } catch (error) {
    if (error instanceof RangeError && locale) return new Intl.NumberFormat(undefined, options);
    throw error;
  }
}
