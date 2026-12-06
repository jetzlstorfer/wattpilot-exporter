const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const config = readFileSync(path.join(root, 'azure.yaml'), 'utf8');
const bicep = readFileSync(path.join(root, 'infra', 'modules', 'container-app.bicep'), 'utf8');
const provisionPaths = [...bicep.match(/excludedPaths:\s*\[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)]
    .map((match) => match[1]);
const publicPaths = ['/', ...provisionPaths];
const subscription = '00000000-0000-0000-0000-000000000001';
const authId = `/subscriptions/${subscription}/resourceGroups/rg-fixture/providers/Microsoft.App/containerApps/wattpilot/authConfigs/current`;
const image = 'docker.io/example/wattpilot:immutable-fixture';

const shells = [
    {
        name: 'posix',
        command: process.platform === 'win32'
            ? path.join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe') : 'sh',
        args: ['-c'],
        mock: `
log_call() {
  printf '%s\\0' "$@" >> "$TEST_LOG"
  printf '\\0' >> "$TEST_LOG"
}
az() {
  log_call az "$@"
  case "$1 $2" in
    'containerapp show')
      [ "$TEST_FAILURE" != image-read ] || return 17
      printf '%s\\n' "$TEST_IMAGE" ;;
    'containerapp job')
      [ "$TEST_FAILURE" != job-update ] || return 18 ;;
    'rest --method')
      [ "$TEST_FAILURE" != auth-list ] || return 19
      printf '%s\\n' "$TEST_AUTH_ID" ;;
    'resource wait')
      [ "$TEST_FAILURE" != revision-ready ] || return 22 ;;
    'resource show')
      [ "$TEST_FAILURE" != auth-read ] || return 20
      printf '%s\\n' "$TEST_EXTRA_PATHS" ;;
    'resource update')
      [ "$TEST_FAILURE" != auth-update ] || return 21 ;;
    *) echo "Unexpected Azure command: $*" >&2; return 64 ;;
  esac
}
azd() { log_call azd "$@"; }
`,
    },
    {
        name: 'windows',
        command: 'pwsh',
        args: ['-NoProfile', '-NonInteractive', '-Command'],
        mock: `
function Write-Call {
  [System.IO.File]::AppendAllText($env:TEST_LOG, ($args -join [char]0) + [char]0 + [char]0)
}
function az {
  Write-Call az @args
  $global:LASTEXITCODE = 0
  switch ("$($args[0]) $($args[1])") {
    'containerapp show' {
      if ($env:TEST_FAILURE -eq 'image-read') { $global:LASTEXITCODE = 17; return }
      $env:TEST_IMAGE
    }
    'containerapp job' {
      if ($env:TEST_FAILURE -eq 'job-update') { $global:LASTEXITCODE = 18 }
    }
    'rest --method' {
      if ($env:TEST_FAILURE -eq 'auth-list') { $global:LASTEXITCODE = 19; return }
      $env:TEST_AUTH_ID
    }
    'resource wait' {
      if ($env:TEST_FAILURE -eq 'revision-ready') { $global:LASTEXITCODE = 22 }
    }
    'resource show' {
      if ($env:TEST_FAILURE -eq 'auth-read') { $global:LASTEXITCODE = 20; return }
      $env:TEST_EXTRA_PATHS
    }
    'resource update' {
      if ($env:TEST_FAILURE -eq 'auth-update') { $global:LASTEXITCODE = 21 }
    }
    default { throw "Unexpected Azure command: $args" }
  }
}
function azd {
  Write-Call azd @args
  $global:LASTEXITCODE = 0
}
`,
    },
];

function runHook(t, shell, { paths = [], failure = '', enabled = true } = {}) {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'wattpilot-hook-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const log = path.join(directory, 'calls');
    const block = config.match(new RegExp(
        `^    ${shell.name}:\\r?\\n      shell: [^\\r\\n]+\\r?\\n      run: \\|\\r?\\n((?:        [^\\r\\n]*\\r?\\n|\\r?\\n)+)`, 'm'));
    assert.ok(block, `missing ${shell.name} literal hook`);
    const source = block[1].replace(/^ {8}/gm, '');
    const result = spawnSync(shell.command, [...shell.args, shell.mock + source], {
        encoding: 'utf8',
        env: {
            ...process.env,
            AZURE_SUBSCRIPTION_ID: subscription,
            AZURE_ENV_NAME: 'fixture',
            AZURE_RESOURCE_GROUP: '',
            AZURE_CONTAINER_APP_NAME: '',
            AZURE_SYNC_JOB_NAME: '',
            TEST_LOG: log,
            TEST_IMAGE: image,
            TEST_AUTH_ID: enabled ? authId : '',
            TEST_EXTRA_PATHS: JSON.stringify(paths.filter((value) => !publicPaths.includes(value)), null, 2),
            TEST_FAILURE: failure,
            MSYS_NO_PATHCONV: '1',
        },
    });
    if (result.error?.code === 'ENOENT') {
        t.skip(`${shell.command} is not installed`);
        return;
    }
    assert.ifError(result.error);
    const calls = readFileSync(log, 'utf8').split('\0\0').filter(Boolean).map((call) => call.split('\0'));
    for (const call of calls.filter((args) => args[0] === 'az')) {
        assert.equal(call[call.indexOf('--subscription') + 1], subscription, 'every Azure call must use the azd subscription');
    }
    return { ...result, calls };
}

for (const shell of shells) {
    test(`${shell.name}: deploy opens home only after revision readiness and preserves existing exclusions`, (t) => {
        assert.ok(!provisionPaths.includes('/'), 'provisioning must not open an older image that still serves data at home');
        let paths = ['/healthz', '/custom/*', '/info'];
        for (let deployment = 0; deployment < 2; deployment++) {
            const result = runHook(t, shell, { paths });
            if (!result) return;
            assert.equal(result.status, 0, result.stderr);
            const jobUpdate = result.calls.find((args) => args.slice(0, 4).join(' ') === 'az containerapp job update');
            assert.equal(jobUpdate[jobUpdate.indexOf('--image') + 1], image);
            const update = result.calls.find((args) => args.slice(0, 3).join(' ') === 'az resource update');
            const ready = result.calls.find((args) => args.slice(0, 3).join(' ') === 'az resource wait');
            assert.equal(ready[ready.indexOf('--ids') + 1], authId.replace('/authConfigs/current', ''));
            assert.match(ready[ready.indexOf('--custom') + 1], /activeRevisionsMode == `"Single"`/);
            assert.match(ready[ready.indexOf('--custom') + 1], /latestReadyRevisionName == properties.latestRevisionName/);
            assert.equal(update[update.indexOf('--ids') + 1], authId);
            assert.ok(result.calls.indexOf(ready) > result.calls.indexOf(jobUpdate));
            assert.ok(result.calls.indexOf(update) > result.calls.indexOf(ready));
            const assignment = update[update.indexOf('--set') + 1];
            const property = 'properties.globalValidation.excludedPaths';
            assert.ok(assignment.startsWith(`${property}=`));
            const addIndex = update.indexOf('--add');
            assert.equal(update[addIndex + 1], property);
            const added = update.slice(addIndex + 2, update.indexOf('--only-show-errors'));
            assert.deepEqual(added, publicPaths, 'only deploy may add home to the provisioning exclusions');
            paths = [...JSON.parse(assignment.slice(property.length + 1)), ...added];
            assert.deepEqual(paths, ['/healthz', '/custom/*', ...publicPaths], 'repeated deployments must not duplicate paths');
            assert.equal(update.filter((arg) => arg === '--set').length, 1, 'no other auth settings may be assigned');
            assert.ok(!update.includes('--enabled') && !update.includes('--action'));

            for (const privatePath of ['/dashboard', '/dashboard/', '/charts', '/settings', '/settings/fetch-price', '/download', '/offline-snapshot', '/offline-shell', '/service-worker.js', '/data-status', '/refresh']) {
                assert.ok(!paths.some((publicPath) => publicPath.endsWith('*')
                    ? privatePath.startsWith(publicPath.slice(0, -1)) : privatePath === publicPath),
                `${privatePath} must remain protected`);
            }
        }
    });

    test(`${shell.name}: absent or disabled Easy Auth is left unchanged`, (t) => {
        const result = runHook(t, shell, { enabled: false });
        if (!result) return;
        assert.equal(result.status, 0, result.stderr);
        assert.ok(!result.calls.some((args) => args[1] === 'resource'));
        assert.match(result.stdout, /Easy Auth is absent or disabled/);
    });

    for (const [failure, status] of [['image-read', 17], ['job-update', 18], ['auth-list', 19], ['revision-ready', 22], ['auth-read', 20], ['auth-update', 21]]) {
        test(`${shell.name}: ${failure} errors fail the deployment`, (t) => {
            const result = runHook(t, shell, { failure });
            if (!result) return;
            assert.equal(result.status, status, result.stderr);
            if (failure !== 'auth-update') {
                assert.ok(!result.calls.some((args) => args.slice(0, 3).join(' ') === 'az resource update'));
            }
        });
    }
}
