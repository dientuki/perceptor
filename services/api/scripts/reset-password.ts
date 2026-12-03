import * as readline from 'readline';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  SHARED_PASSWORD_MIN_LENGTH,
  isSharedPasswordLongEnough,
  setProwlarrLogin,
  setQbittorrentLogin,
} from '../src/shared-login/shared-login';
import { resolveAdminUsername } from '../src/shared-login/admin-username';
import { decideSharedLogin, formatUserList, parseUserChoice } from '../src/shared-login/reset-target';

function promptHidden(query: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const rlAny = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WritableStream };
    rlAny._writeToOutput = (stringToWrite: string) => {
      if (stringToWrite === query) {
        rlAny.output.write(stringToWrite);
      }
    };

    rl.question(query, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

function promptPlainIterator(rl: readline.Interface): AsyncIterator<string> {
  return rl[Symbol.asyncIterator]();
}

async function promptPlain(iter: AsyncIterator<string>, query: string): Promise<string> {
  process.stdout.write(query);
  const { value, done } = await iter.next();
  if (done || value === undefined) {
    throw new Error('stdin cerrado antes de recibir la entrada esperada');
  }
  return value;
}

async function prompt(query: string): Promise<string> {
  if (process.stdin.isTTY) {
    return promptHidden(query);
  }

  if (!promptPlainRl) {
    promptPlainRl = readline.createInterface({ input: process.stdin, output: process.stdout });
    promptPlainIter = promptPlainIterator(promptPlainRl);
  }
  return promptPlain(promptPlainIter!, query);
}

let promptPlainRl: readline.Interface | undefined;
let promptPlainIter: AsyncIterator<string> | undefined;

function promptVisible(query: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(query, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

type ResetTarget = { id: string; username: string; name: string; isAdmin: boolean };

// Spec 134, REQ-4
async function pickUser(prisma: PrismaService): Promise<ResetTarget> {
  const rows = await prisma.user.findMany({
    select: { id: true, username: true, name: true, isAdmin: true, isEnabled: true },
    orderBy: { username: 'asc' },
  });
  if (rows.length === 0) {
    process.stderr.write('No hay usuarios. No se modificó nada.\n');
    process.exit(1);
  }

  for (const line of formatUserList(rows)) {
    process.stdout.write(`${line}\n`);
  }

  const index = parseUserChoice(await promptVisible('Número de usuario: '), rows.length);
  if (index === null) {
    process.stderr.write('Elección inválida. No se modificó nada.\n');
    process.exit(1);
  }

  const chosen = rows[index];
  process.stdout.write(`Usuario elegido: ${chosen.username} — ${chosen.name}\n`);
  const confirmation = (await promptVisible('¿Confirmar? [s/N] ')).trim();
  if (confirmation !== 's' && confirmation !== 'S') {
    process.stderr.write('Cancelado. No se modificó nada.\n');
    process.exit(1);
  }
  return chosen;
}

async function main() {
  const usernameArg = process.argv[2];
  // Spec 134, REQ-5
  if (!usernameArg && !process.stdin.isTTY) {
    process.stderr.write('Uso: password:reset <username>\n');
    process.exit(1);
  }

  const prisma = new PrismaService();

  try {
    await prisma.$connect();

    let user: ResetTarget;
    if (usernameArg) {
      const found = await prisma.user.findUnique({
        where: { username: usernameArg },
        select: { id: true, username: true, name: true, isAdmin: true },
      });
      if (!found) {
        process.stderr.write(`Usuario "${usernameArg}" no encontrado\n`);
        process.exit(1);
      }
      user = found;
    } else {
      user = await pickUser(prisma);
    }

    const password = await prompt('Nueva contraseña: ');
    const confirmation = await prompt('Confirmá la contraseña: ');

    if (password !== confirmation) {
      process.stderr.write('Las contraseñas no coinciden. No se modificó nada.\n');
      process.exit(1);
    }

    if (password.length === 0) {
      process.stderr.write('La contraseña no puede estar vacía. No se modificó nada.\n');
      process.exit(1);
    }

    // Spec 134, REQ-6 REQ-7
    const decision = decideSharedLogin(user, resolveAdminUsername());
    if (decision.shared && !isSharedPasswordLongEnough(password)) {
      process.stderr.write(
        `La contraseña del administrador debe tener al menos ${SHARED_PASSWORD_MIN_LENGTH} caracteres (mínimo de qBittorrent). No se modificó nada.\n`,
      );
      process.exit(1);
    }

    const hashed = await bcrypt.hash(password, 10);
    await prisma.user.update({ where: { id: user.id }, data: { password: hashed } });

    process.stdout.write(`App: contraseña actualizada para "${user.username}".\n`);

    if (!decision.shared) {
      process.stdout.write(
        `qBittorrent y Prowlarr no se tocaron: "${user.username}" no es administrador.\n`,
      );
    } else {
      const rows = await prisma.setting.findMany();
      const config = rows.reduce<Record<string, string>>((map, row) => {
        map[row.key] = row.value;
        return map;
      }, {});

      const labels = { qbittorrent: 'qBittorrent', prowlarr: 'Prowlarr' };
      const results = [
        await setQbittorrentLogin(config, decision.loginName, password),
        await setProwlarrLogin(config, decision.loginName, password),
      ];

      process.stdout.write(`qBittorrent y Prowlarr: usuario "${decision.loginName}".\n`);

      for (const result of results) {
        process.stdout.write(
          result.ok
            ? `${labels[result.target]}: actualizado\n`
            : `${labels[result.target]}: NO actualizado (${result.reason})\n`,
        );
      }

      if (results.some((result) => !result.ok)) {
        process.stdout.write('Podés volver a ejecutar este comando cuando el servicio vuelva a estar disponible.\n');
        process.exitCode = 1;
      }
    }
  } finally {
    promptPlainRl?.close();
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error('Error ejecutando password:reset:', e);
  process.exit(1);
});
