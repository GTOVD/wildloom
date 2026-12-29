/** Public operator identity. Empty until a host fills HOSTING.md and these env vars. */

function trim(value: string | undefined): string {
  return value?.trim() ?? "";
}

export type PublishedOperator = {
  name: string;
  location: string;
  contact: string;
  filled: boolean;
};

export function publishedOperator(
  env: NodeJS.ProcessEnv = process.env,
): PublishedOperator {
  const name = trim(env.NEXT_PUBLIC_OPERATOR_NAME);
  const location = trim(env.NEXT_PUBLIC_OPERATOR_LOCATION);
  const contact = trim(env.NEXT_PUBLIC_OPERATOR_CONTACT);
  return {
    name,
    location,
    contact,
    filled: Boolean(name && location && contact),
  };
}
