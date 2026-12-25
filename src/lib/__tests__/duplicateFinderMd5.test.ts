import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DriveFile } from '../../types/drive';
import {
  buildDuplicateComparisonPair,
  DuplicateFileProvenance,
  findDuplicateFiles,
  formatProvenanceSummary,
  formatShortMd5,
} from '../duplicateFinder';

describe('duplicateFinder MD5 cross-source & side-by-side comparison', () => {
  it('detects identical MD5 hashes across Media Bank and connected Google Drive folders while keeping Media Bank asset as primary', () => {
    const mediaBankCopy: DriveFile = {
      id: 'mb-clip-1',
      name: 'hero-intro.mp4',
      mimeType: 'video/mp4',
      size: '15728640',
      md5Checksum: 'A1B2C3D4E5F60718293A4B5C6D7E8F90',
      modifiedTime: '2026-11-12T10:00:00.000Z',
      parents: ['folder-bank'],
    };

    const driveFolderDuplicate: DriveFile = {
      id: 'drive-copy-2',
      name: 'hero-intro-archive-backup.mp4',
      mimeType: 'video/mp4',
      size: '15728640',
      md5Checksum: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
      modifiedTime: '2026-11-10T08:00:00.000Z',
      parents: ['folder-client'],
    };

    const uniqueFile: DriveFile = {
      id: 'unique-3',
      name: 'broll.mp4',
      mimeType: 'video/mp4',
      size: '5242880',
      md5Checksum: '11112222333344445555666677778888',
      modifiedTime: '2026-11-11T09:00:00.000Z',
      parents: ['root'],
    };

    const report = findDuplicateFiles(
      [driveFolderDuplicate, mediaBankCopy, uniqueFile],
      {
        includeTrashed: true,
        mediaBankFileIds: new Set(['mb-clip-1']),
      }
    );

    assert.equal(report.groupCount, 1);
    assert.equal(report.md5GroupCount, 1);
    assert.equal(report.hashGroupCount, 1);
    assert.equal(report.totalDuplicateFiles, 1);
    assert.equal(report.reclaimableBytes, 15728640);

    const group = report.groups[0];
    assert.equal(group.matchReason, 'hash');
    assert.equal(group.hashAlgorithm, 'md5');
    assert.equal(group.md5Checksum, 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
    assert.equal(group.hasMediaBankFiles, true);
    // Media Bank file is sorted first as default Keep copy
    assert.equal(group.files[0].id, 'mb-clip-1');
    assert.equal(group.files[1].id, 'drive-copy-2');

    const provenanceById: Record<string, DuplicateFileProvenance> = {
      'mb-clip-1': {
        fileId: 'mb-clip-1',
        origins: ['media-bank', 'my-drive'],
        folderName: 'Studio Assets',
        inMediaBank: true,
      },
      'drive-copy-2': {
        fileId: 'drive-copy-2',
        origins: ['my-drive'],
        folderName: 'Client Projects',
        inMediaBank: false,
      },
    };

    const pair = buildDuplicateComparisonPair(group, undefined, undefined, provenanceById);
    assert.ok(pair);
    assert.equal(pair.primaryFile.id, 'mb-clip-1');
    assert.equal(pair.candidateFile.id, 'drive-copy-2');
    assert.equal(pair.md5Match, true);
    assert.equal(pair.sameSize, true);
    assert.equal(pair.sameName, false);
    assert.equal(pair.sameFolder, false);
    assert.ok(pair.differences.includes('Different filename'));
    assert.ok(pair.differences.includes('Different folder / location'));
    assert.ok(pair.differences.includes('Media Bank status differs'));

    assert.equal(
      formatProvenanceSummary(mediaBankCopy, provenanceById['mb-clip-1']),
      'Media Bank · Studio Assets'
    );
    assert.equal(
      formatProvenanceSummary(driveFolderDuplicate, provenanceById['drive-copy-2']),
      'Client Projects'
    );
    assert.equal(formatShortMd5(group.md5Checksum), 'a1b2c3d4…6d7e8f90');

    // Swapping primary Keep file updates comparison pair cleanly
    const swapped = buildDuplicateComparisonPair(
      group,
      'drive-copy-2',
      'mb-clip-1',
      provenanceById
    );
    assert.ok(swapped);
    assert.equal(swapped.primaryFile.id, 'drive-copy-2');
    assert.equal(swapped.candidateFile.id, 'mb-clip-1');
  });

  it('merges richer Drive md5Checksum when the same file ID appears in Media Bank without hash and in Drive with hash', () => {
    const bankStub: DriveFile = {
      id: 'file-1',
      name: 'voiceover.wav',
      mimeType: 'audio/wav',
      size: '4194304',
      modifiedTime: '2026-11-10T10:00:00.000Z',
    };
    const driveFull: DriveFile = {
      id: 'file-1',
      name: 'voiceover.wav',
      mimeType: 'audio/wav',
      size: '4194304',
      md5Checksum: 'deadbeefcafebabe1234567890abcdef',
      modifiedTime: '2026-11-10T10:00:00.000Z',
      parents: ['folder-audio'],
    };
    const duplicateInFolder: DriveFile = {
      id: 'file-2',
      name: 'voiceover_copy.wav',
      mimeType: 'audio/wav',
      size: '4194304',
      md5Checksum: 'deadbeefcafebabe1234567890abcdef',
      modifiedTime: '2026-11-11T10:00:00.000Z',
      parents: ['folder-backup'],
    };

    const report = findDuplicateFiles([bankStub, driveFull, duplicateInFolder], {
      mediaBankFileIds: new Set(['file-1']),
    });

    assert.equal(report.scannedCount, 2);
    assert.equal(report.md5GroupCount, 1);
    assert.equal(report.groups[0].files.length, 2);
    assert.equal(report.groups[0].files[0].parents?.[0], 'folder-audio');
  });
});
