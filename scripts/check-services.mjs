// Compares our descriptions with the real servers. It needs no account, where the service shows
// its list of tools to everyone.
import { connect, knownServices } from '../dist/index.js';

async function check(service) {
  const problems = [];
  try {
    const connection = await connect(service, { questions: true });
    const real = new Map((await connection.tools()).map((tool) => [tool.name, tool]));
    await connection.close();
    for (const name of real.keys()) {
      if (!service.tools?.[name]) problems.push(`"${name}" is new`);
    }
    for (const [name, { recipients = {} }] of Object.entries(service.tools ?? {})) {
      const tool = real.get(name);
      if (!tool) {
        problems.push(`"${name}" is gone`);
        continue;
      }
      for (const argument of new Set(Object.values(recipients).flat())) {
        if (!tool.input.properties?.[argument]) problems.push(`"${name}" has no "${argument}"`);
      }
    }
  } catch (error) {
    if (error.code === 'not_allowed') {
      return { service, problems, skipped: true };
    }
    problems.push(error.message);
  }
  return { service, problems };
}

for (const { service, problems, skipped } of await Promise.all(knownServices.map(check))) {
  if (skipped) console.log(`- ${service.name}: not compared, because it needs an account`);
  else console.log(`${problems.length > 0 ? '✗' : '✓'} ${service.name}`);
  for (const problem of problems) console.log(`    ${problem}`);
  if (problems.length > 0) process.exitCode = 1;
}
