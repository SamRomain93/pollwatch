// A quick check for the simple table DDL used by the migrations. The database
// drill independently inspects pg_class after actually applying the SQL.
/** @param {string} sql */
export function missingRls(sql) {
  const ddl = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
  const tables = new Map()
  const statements = /\b(create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?|alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?)(?:(?:public|"public")\s*\.\s*)?("[\w$]+"|[\w$]+)(?=\s|\(|;|$)(?:\s+(enable|disable)\s+row\s+level\s+security\b)?/gi
  for (const [, action, identifier, operation] of ddl.matchAll(statements)) {
    const name = identifier.startsWith('"') ? identifier.slice(1, -1) : identifier.toLowerCase()
    if (/^create/i.test(action)) {
      if (!tables.has(name)) tables.set(name, false)
    } else if (operation && tables.has(name)) {
      tables.set(name, operation.toLowerCase() === 'enable')
    }
  }
  return [...tables.keys()].filter((name) => !tables.get(name))
}
