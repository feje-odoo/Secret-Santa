// Country names offered while typing (people can still type any name).
export const COUNTRIES = [
  'Afghanistan', 'Albania', 'Algeria', 'Andorra', 'Angola', 'Antigua and Barbuda', 'Argentina', 'Armenia',
  'Australia', 'Austria', 'Azerbaijan', 'Bahamas', 'Bahrain', 'Bangladesh', 'Barbados', 'Belarus', 'Belgium',
  'Belize', 'Benin', 'Bhutan', 'Bolivia', 'Bosnia and Herzegovina', 'Botswana', 'Brazil', 'Brunei', 'Bulgaria',
  'Burkina Faso', 'Burundi', 'Cambodia', 'Cameroon', 'Canada', 'Cape Verde', 'Central African Republic', 'Chad',
  'Chile', 'China', 'Colombia', 'Comoros', 'Congo', 'Costa Rica', 'Côte d’Ivoire', 'Croatia', 'Cuba', 'Cyprus',
  'Czechia', 'Democratic Republic of the Congo', 'Denmark', 'Djibouti', 'Dominica', 'Dominican Republic',
  'Ecuador', 'Egypt', 'El Salvador', 'Equatorial Guinea', 'Eritrea', 'Estonia', 'Eswatini', 'Ethiopia', 'Fiji',
  'Finland', 'France', 'Gabon', 'Gambia', 'Georgia', 'Germany', 'Ghana', 'Greece', 'Grenada', 'Guatemala',
  'Guinea', 'Guinea-Bissau', 'Guyana', 'Haiti', 'Honduras', 'Hong Kong', 'Hungary', 'Iceland', 'India',
  'Indonesia', 'Iran', 'Iraq', 'Ireland', 'Israel', 'Italy', 'Jamaica', 'Japan', 'Jordan', 'Kazakhstan', 'Kenya',
  'Kiribati', 'Kosovo', 'Kuwait', 'Kyrgyzstan', 'Laos', 'Latvia', 'Lebanon', 'Lesotho', 'Liberia', 'Libya',
  'Liechtenstein', 'Lithuania', 'Luxembourg', 'Macao', 'Madagascar', 'Malawi', 'Malaysia', 'Maldives', 'Mali',
  'Malta', 'Marshall Islands', 'Mauritania', 'Mauritius', 'Mexico', 'Micronesia', 'Moldova', 'Monaco',
  'Mongolia', 'Montenegro', 'Morocco', 'Mozambique', 'Myanmar', 'Namibia', 'Nauru', 'Nepal', 'Netherlands',
  'New Zealand', 'Nicaragua', 'Niger', 'Nigeria', 'North Korea', 'North Macedonia', 'Norway', 'Oman',
  'Pakistan', 'Palau', 'Palestine', 'Panama', 'Papua New Guinea', 'Paraguay', 'Peru', 'Philippines', 'Poland',
  'Portugal', 'Puerto Rico', 'Qatar', 'Romania', 'Russia', 'Rwanda', 'Saint Kitts and Nevis', 'Saint Lucia',
  'Saint Vincent and the Grenadines', 'Samoa', 'San Marino', 'São Tomé and Príncipe', 'Saudi Arabia', 'Senegal',
  'Serbia', 'Seychelles', 'Sierra Leone', 'Singapore', 'Slovakia', 'Slovenia', 'Solomon Islands', 'Somalia',
  'South Africa', 'South Korea', 'South Sudan', 'Spain', 'Sri Lanka', 'Sudan', 'Suriname', 'Sweden',
  'Switzerland', 'Syria', 'Taiwan', 'Tajikistan', 'Tanzania', 'Thailand', 'Timor-Leste', 'Togo', 'Tonga',
  'Trinidad and Tobago', 'Tunisia', 'Türkiye', 'Turkmenistan', 'Tuvalu', 'Uganda', 'Ukraine',
  'United Arab Emirates', 'United Kingdom', 'United States', 'Uruguay', 'Uzbekistan', 'Vanuatu', 'Vatican City',
  'Venezuela', 'Vietnam', 'Yemen', 'Zambia', 'Zimbabwe',
];

const ALIASES: Record<string, string> = {
  uk: 'United Kingdom', 'great britain': 'United Kingdom', england: 'United Kingdom', scotland: 'United Kingdom',
  wales: 'United Kingdom', usa: 'United States', us: 'United States', 'united states of america': 'United States',
  america: 'United States', turkey: 'Türkiye', holland: 'Netherlands', 'the netherlands': 'Netherlands',
  'czech republic': 'Czechia', uae: 'United Arab Emirates', 'ivory coast': 'Côte d’Ivoire', 'cote d\'ivoire': 'Côte d’Ivoire',
  'côte d\'ivoire': 'Côte d’Ivoire', burma: 'Myanmar', swaziland: 'Eswatini', 'east timor': 'Timor-Leste',
  korea: 'South Korea', 'republic of korea': 'South Korea', drc: 'Democratic Republic of the Congo',
  'republic of the congo': 'Congo', macedonia: 'North Macedonia', 'cabo verde': 'Cape Verde', belgique: 'Belgium',
  'belgië': 'Belgium', deutschland: 'Germany', españa: 'Spain', bharat: 'India',
};

/** The list's spelling of a country someone typed before there was a list, if we know it. */
export function canonicalCountry(value: string | null | undefined): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  const low = v.toLowerCase();
  return COUNTRIES.find((c) => c.toLowerCase() === low) ?? ALIASES[low] ?? v;
}

/**
 * A country dropdown. An older free-text value that isn't on the list stays
 * selectable, so saving a profile never changes it by surprise.
 */
export function CountrySelect({ id, value, onChange, required, emptyLabel = 'Choose your country…', invalid }: {
  id: string; value: string; onChange: (v: string) => void; required?: boolean; emptyLabel?: string; invalid?: boolean;
}) {
  const current = canonicalCountry(value);
  const extra = current && !COUNTRIES.includes(current) ? current : null;
  return (
    <select id={id} value={current} onChange={(e) => onChange(e.target.value)} aria-required={required || undefined}
      aria-invalid={invalid || undefined} autoComplete="country-name">
      <option value="" disabled={required}>{emptyLabel}</option>
      {extra ? <option value={extra}>{extra}</option> : null}
      {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
    </select>
  );
}
