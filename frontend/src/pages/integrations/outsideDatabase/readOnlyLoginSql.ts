const quoted = (name: string): string => `\`${name.replace(/`/g, '``')}\``;

/**
 * The statements that make a login which can only read, for the other server's
 * administrator to run. Placeholders stand in capitals until the database and
 * the address the other server sees are known.
 */
export const readOnlyLoginSql = (database: string | null, seenAs: string | null): string => {
  const user = `'logbook_reader'@'${seenAs ?? 'LOGBOOK_ADDRESS'}'`;
  return [
    `CREATE USER ${user} IDENTIFIED BY 'choose-a-long-password' REQUIRE SSL;`,
    `GRANT SELECT ON ${quoted(database ?? 'DATABASE_NAME')}.* TO ${user};`,
  ].join('\n');
};
