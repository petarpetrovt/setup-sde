import * as exec from '@actions/exec';
import * as core from '@actions/core';
import * as tool from '@actions/tool-cache';
import * as cache from '@actions/cache';
import * as path from 'path';
import fs from 'fs';
import crypto from 'crypto';

const defaultEnvironmentVariableName: string = "SDE_PATH";
const defaultSdeVersion: string = "10.17.0";
const releases: Record<string, { date: string; sha256: Record<string, string>; }> = {
    "10.17.0": {
        date: "2026-12-02",
        sha256: {
            lin: "3E09681A4580A9385FB9446B949797AC2A36478AA0AF6486CCAB96481361035C",
            win: "5A05E671BEE9FBC9FD834078D014FF63F97915E13EAB4D42AE8BA2C99DFE6F82",
        },
    },
    "10.13.1": {
        date: "2026-07-28",
        sha256: {
            lin: "94E97D623FEC54385686E1E7BA65EBC9941748C05EE451423948334892BF2B50",
            win: "74E626EDE09B0BAA5011FC9E51B58627EA92C3FC0BAE5FD7DB34B490F335F651",
        },
    },
    "10.8.0": {
        date: "2026-03-15",
        sha256: {
            lin: "50B320CD226ACEF7A491F5B321FC1BE3C3C7984F9E27A456E64894B5B0979DD3",
            win: "176F87C80EB42BB91B73E1428F4A0FD067DF322F901F9B4359B20B86B92C2BAE",
        },
    },
    "9.58.0": {
        date: "2025-06-16",
        sha256: {
            lin: "F849ACECAD4C9B108259C643B2688FD65C35723CD23368ABE5DD64B917CC18C0",
            win: "EBB8B3B63FCB0B6C1F9721118BA4883703D2AED9E0DB2DEFED4E44FBA78D9CA9",
        },
    },
};

function getPlatformIdentifier(): string {
    switch (process.platform) {
        case "win32":
            return `win`;
        case "linux":
            return `lin`;
        default:
            throw new Error(`Platform '${process.platform}' is not supported in this context.`);
    }
}

function getBinaryPair(version: string): { filename: string; sha256: string; } {
    const platform: string = getPlatformIdentifier();
    const release = releases[version];

    if (!release) {
        throw new Error(`SDE version '${version}' is not supported in this context.`);
    }

    return {
        filename: `sde-external-${version}-${release.date}-${platform}.tar.xz`,
        sha256: release.sha256[platform],
    };
}

async function computeSha256(filePath: string): Promise<string> {
    const data = await fs.promises.readFile(filePath);
    return crypto.createHash('sha256').update(data).digest('hex').toUpperCase();
}

async function downloadTarballCached(
    url: string,
    version: string,
    tarFilePath: string,
    expectedSha256: string,
    auth: string | undefined,
): Promise<void> {
    const cacheKey = `sde-${version}-${getPlatformIdentifier()}`;

    let restored = false;
    try {
        if (await cache.restoreCache([tarFilePath], cacheKey)) {
            core.info(`Cache hit for key '${cacheKey}'.`);
            restored = true;
        }
    } catch (e: any) {
        core.warning("Failed to restore from cache.");
        core.warning(e);
    }

    if (!restored) {
        await tool.downloadTool(url, tarFilePath, auth);
    }

    // Verify integrity (also guards against a poisoned/corrupt cache entry)
    const actualSha256 = await computeSha256(tarFilePath);
    if (actualSha256 !== expectedSha256) {
        throw new Error(`SHA256 mismatch for SDE ${version}: expected ${expectedSha256}, got ${actualSha256}`);
    }

    if (!restored) {
        try {
            await cache.saveCache([tarFilePath], cacheKey);
            core.info(`Saved SDE tarball to cache with key '${cacheKey}'.`);
        } catch (e: any) {
            core.warning("Failed to save to cache.");
            core.warning(e);
        }
    }
}

async function run(): Promise<void> {
    try {
        const environmentVariableName = core.getInput("environmentVariableName") || defaultEnvironmentVariableName;
        if (!environmentVariableName || environmentVariableName.length <= 0) {
            core.setFailed("Missing environment variable name input variable.");
            return;
        }

        const sdeVersion = core.getInput("sdeVersion") || defaultSdeVersion;
        if (!sdeVersion || sdeVersion.length <= 0) {
            core.setFailed("Missing SDE version input variable.");
            return;
        }

        core.info(`environmentVariableName: ${environmentVariableName}`);
        core.info(`sdeVersion: ${sdeVersion}`);

        const { filename, sha256: expectedSha256 } = getBinaryPair(sdeVersion);
        const url: string = `https://github.com/petarpetrovt/setup-sde/releases/download/binaries/${filename}`;
        const auth: string | undefined = process.env.GITHUB_TOKEN ? `Bearer ${process.env.GITHUB_TOKEN}` : undefined;
        const outputDirectory: string = `.output`;
        const tarFilePath: string = path.join(outputDirectory, `sde-temp-file.tar.bz2`);
        const extractedFilesPath: string = path.join(outputDirectory, `sde-temp-files`);

        await fs.promises.mkdir(outputDirectory, { recursive: true });

        // Download (or restore from cache) and verify integrity
        await downloadTarballCached(url, sdeVersion, tarFilePath, expectedSha256, auth);

        // Ensure file permissions
        // TODO: is this needed when working with @actions/tool-cache
        if (process.platform != "win32") {
            await exec.exec(`sudo chmod`, ['-R', '777', __dirname]);
            await exec.exec(`sudo chmod`, ['-R', '777', outputDirectory]);
        }

        // Extract tool
        if (process.platform != "win32") {
            await tool.extractTar(tarFilePath, extractedFilesPath, ["x"]);
        }
        else {
            // TODO: hangs indefinitely in github action targeting windows-latest
            // await tool.extractTar(tarFilePath, extractedFilesPath);

            // Ensure output directory
            await fs.promises.mkdir(extractedFilesPath, {
                recursive: true
            });

            // TODO: get path from ENV
            const tarExePath = "C:\\Program Files\\Git\\usr\\bin\\tar.exe";
            await exec.exec(`"${tarExePath}"`, [`x`, `--force-local`, `-C`, `${extractedFilesPath}`, `-f`, `${tarFilePath}`]);
        }

        // Ensure export path
        const filesPaths: string[] = await fs.promises.readdir(extractedFilesPath);
        if (filesPaths && filesPaths.length === 1) {
            // Ensure unzip directory permissions
            // TODO: is this needed when working with @actions/tool-cache
            if (process.platform != "win32") {
                await exec.exec(`sudo chmod`, ['-R', '777', outputDirectory]);
            }

            // Export SDE path
            const sdePath = path.resolve(path.join(extractedFilesPath, filesPaths[0]));
            core.exportVariable(environmentVariableName, sdePath);
        } else {
            core.setFailed(`Failed to get SDE path.`);
        }
    }
    catch (e: any) {
        core.setFailed(`An error has occurred while setuping SDE binaries.`);
        core.error(e);
    }
}

run();