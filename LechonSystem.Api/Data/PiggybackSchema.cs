using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Data;

public static class PiggybackSchema
{
    public static async Task InitializeAsync(LechonDbContext context)
    {
        await using var transaction = await context.Database.BeginTransactionAsync();
        await KitchenCapacitySchema.LockAsync(context);
        await context.Database.ExecuteSqlRawAsync("""
            IF OBJECT_ID(N'PiggybackPoleLinks', N'U') IS NULL
            BEGIN
                CREATE TABLE PiggybackPoleLinks (
                    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_PiggybackPoleLinks PRIMARY KEY,
                    BranchId int NOT NULL CONSTRAINT DF_PiggybackPoleLinks_BranchId DEFAULT (1),
                    ScheduleDate date NOT NULL,
                    HostOrderId int NOT NULL,
                    HostHeadIndex int NOT NULL CONSTRAINT DF_PiggybackPoleLinks_HostHeadIndex DEFAULT (1),
                    HostOrderItemId int NULL,
                    HostScheduleId int NULL,
                    BellyOrderId int NOT NULL,
                    BellyUnitIndex int NOT NULL CONSTRAINT DF_PiggybackPoleLinks_BellyUnitIndex DEFAULT (1),
                    BellyOrderItemId int NULL,
                    BellyScheduleId int NULL,
                    PoleLabel nvarchar(20) NOT NULL,
                    MatchType nvarchar(20) NOT NULL,
                    SyncedTahiTime datetime2 NOT NULL,
                    SyncedSalangTime datetime2 NOT NULL,
                    HostShiftMinutes int NOT NULL,
                    BellyShiftMinutes int NOT NULL,
                    BellyPullOffTime datetime2 NOT NULL,
                    OriginalHostTahiTime datetime2 NULL,
                    OriginalHostSalangTime datetime2 NULL,
                    OriginalHostIsManualOverride bit NOT NULL CONSTRAINT DF_PiggybackPoleLinks_OrigHostMod DEFAULT (0),
                    OriginalBellyTahiTime datetime2 NULL,
                    OriginalBellySalangTime datetime2 NULL,
                    OriginalBellyIsManualOverride bit NOT NULL CONSTRAINT DF_PiggybackPoleLinks_OrigBellyMod DEFAULT (0),
                    CreatedBy nvarchar(150) NOT NULL,
                    CreatedAt datetime2 NOT NULL CONSTRAINT DF_PiggybackPoleLinks_CreatedAt DEFAULT (SYSUTCDATETIME())
                );
            END;

            IF COL_LENGTH('PiggybackPoleLinks', 'HostOrderItemId') IS NULL
                ALTER TABLE PiggybackPoleLinks ADD HostOrderItemId int NULL;
            IF COL_LENGTH('PiggybackPoleLinks', 'HostScheduleId') IS NULL
                ALTER TABLE PiggybackPoleLinks ADD HostScheduleId int NULL;
            IF COL_LENGTH('PiggybackPoleLinks', 'BellyOrderItemId') IS NULL
                ALTER TABLE PiggybackPoleLinks ADD BellyOrderItemId int NULL;
            IF COL_LENGTH('PiggybackPoleLinks', 'BellyScheduleId') IS NULL
                ALTER TABLE PiggybackPoleLinks ADD BellyScheduleId int NULL;
            IF COL_LENGTH('PiggybackPoleLinks', 'OriginalHostIsManualOverride') IS NULL
                ALTER TABLE PiggybackPoleLinks ADD OriginalHostIsManualOverride bit NOT NULL
                    CONSTRAINT DF_PiggybackPoleLinks_OrigHostMod DEFAULT (0) WITH VALUES;
            IF COL_LENGTH('PiggybackPoleLinks', 'OriginalBellyIsManualOverride') IS NULL
                ALTER TABLE PiggybackPoleLinks ADD OriginalBellyIsManualOverride bit NOT NULL
                    CONSTRAINT DF_PiggybackPoleLinks_OrigBellyMod DEFAULT (0) WITH VALUES;

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'UQ_PiggybackPoleLinks_Date_Host'
                  AND object_id = OBJECT_ID(N'PiggybackPoleLinks'))
                CREATE UNIQUE INDEX UQ_PiggybackPoleLinks_Date_Host
                    ON PiggybackPoleLinks (ScheduleDate, HostOrderId, HostHeadIndex);

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'UQ_PiggybackPoleLinks_Date_Belly'
                  AND object_id = OBJECT_ID(N'PiggybackPoleLinks'))
                CREATE UNIQUE INDEX UQ_PiggybackPoleLinks_Date_Belly
                    ON PiggybackPoleLinks (ScheduleDate, BellyOrderId, BellyUnitIndex);

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'IX_PiggybackPoleLinks_Date_Branch'
                  AND object_id = OBJECT_ID(N'PiggybackPoleLinks'))
                CREATE INDEX IX_PiggybackPoleLinks_Date_Branch
                    ON PiggybackPoleLinks (ScheduleDate, BranchId);

            IF OBJECT_ID(N'PiggybackStandaloneBellies', N'U') IS NULL
            BEGIN
                CREATE TABLE PiggybackStandaloneBellies (
                    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_PiggybackStandaloneBellies PRIMARY KEY,
                    BranchId int NOT NULL CONSTRAINT DF_PiggybackStandaloneBellies_BranchId DEFAULT (1),
                    ScheduleDate date NOT NULL,
                    BellyOrderId int NOT NULL,
                    BellyUnitIndex int NOT NULL CONSTRAINT DF_PiggybackStandaloneBellies_BellyUnitIndex DEFAULT (1),
                    BellyOrderItemId int NULL,
                    BellyScheduleId int NULL,
                    CreatedBy nvarchar(150) NOT NULL,
                    CreatedAt datetime2 NOT NULL CONSTRAINT DF_PiggybackStandaloneBellies_CreatedAt DEFAULT (SYSUTCDATETIME())
                );
            END;

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'UQ_PiggybackStandaloneBellies_Date_Belly'
                  AND object_id = OBJECT_ID(N'PiggybackStandaloneBellies'))
                CREATE UNIQUE INDEX UQ_PiggybackStandaloneBellies_Date_Belly
                    ON PiggybackStandaloneBellies (ScheduleDate, BellyOrderId, BellyUnitIndex);

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'IX_PiggybackStandaloneBellies_Date_Branch'
                  AND object_id = OBJECT_ID(N'PiggybackStandaloneBellies'))
                CREATE INDEX IX_PiggybackStandaloneBellies_Date_Branch
                    ON PiggybackStandaloneBellies (ScheduleDate, BranchId);

            IF OBJECT_ID(N'BellyPoleGroups', N'U') IS NULL
            BEGIN
                CREATE TABLE BellyPoleGroups (
                    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_BellyPoleGroups PRIMARY KEY,
                    BranchId int NOT NULL CONSTRAINT DF_BellyPoleGroups_BranchId DEFAULT (1),
                    ScheduleDate date NOT NULL,
                    PoleLabel nvarchar(20) NOT NULL,
                    SyncedTahiTime datetime2 NOT NULL,
                    SyncedSalangTime datetime2 NOT NULL,
                    IsSqueeze bit NOT NULL CONSTRAINT DF_BellyPoleGroups_IsSqueeze DEFAULT (0),
                    CreatedBy nvarchar(150) NOT NULL,
                    CreatedAt datetime2 NOT NULL CONSTRAINT DF_BellyPoleGroups_CreatedAt DEFAULT (SYSUTCDATETIME())
                );
            END;

            IF COL_LENGTH('BellyPoleGroups', 'IsSqueeze') IS NULL
                ALTER TABLE BellyPoleGroups ADD IsSqueeze bit NOT NULL
                    CONSTRAINT DF_BellyPoleGroups_IsSqueeze DEFAULT (0) WITH VALUES;

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'IX_BellyPoleGroups_Date_Branch'
                  AND object_id = OBJECT_ID(N'BellyPoleGroups'))
                CREATE INDEX IX_BellyPoleGroups_Date_Branch
                    ON BellyPoleGroups (ScheduleDate, BranchId);

            IF OBJECT_ID(N'BellyPoleGroupMembers', N'U') IS NULL
            BEGIN
                CREATE TABLE BellyPoleGroupMembers (
                    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_BellyPoleGroupMembers PRIMARY KEY,
                    GroupId int NOT NULL CONSTRAINT FK_BellyPoleGroupMembers_GroupId
                        FOREIGN KEY REFERENCES BellyPoleGroups(Id) ON DELETE CASCADE,
                    ScheduleDate date NOT NULL,
                    BellyOrderId int NOT NULL,
                    BellyUnitIndex int NOT NULL CONSTRAINT DF_BellyPoleGroupMembers_BellyUnitIndex DEFAULT (1),
                    BellyOrderItemId int NULL,
                    BellyScheduleId int NULL,
                    BellyShiftMinutes int NOT NULL CONSTRAINT DF_BellyPoleGroupMembers_Shift DEFAULT (0),
                    OriginalBellyTahiTime datetime2 NULL,
                    OriginalBellySalangTime datetime2 NULL,
                    OriginalBellyIsManualOverride bit NOT NULL CONSTRAINT DF_BellyPoleGroupMembers_OrigMod DEFAULT (0)
                );
            END;

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'UQ_BellyPoleGroupMembers_Date_Belly'
                  AND object_id = OBJECT_ID(N'BellyPoleGroupMembers'))
                CREATE UNIQUE INDEX UQ_BellyPoleGroupMembers_Date_Belly
                    ON BellyPoleGroupMembers (ScheduleDate, BellyOrderId, BellyUnitIndex);

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'IX_BellyPoleGroupMembers_GroupId'
                  AND object_id = OBJECT_ID(N'BellyPoleGroupMembers'))
                CREATE INDEX IX_BellyPoleGroupMembers_GroupId
                    ON BellyPoleGroupMembers (GroupId);

            IF OBJECT_ID(N'BellyAutoGroupOptOuts', N'U') IS NULL
            BEGIN
                CREATE TABLE BellyAutoGroupOptOuts (
                    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_BellyAutoGroupOptOuts PRIMARY KEY,
                    BranchId int NOT NULL CONSTRAINT DF_BellyAutoGroupOptOuts_BranchId DEFAULT (1),
                    ScheduleDate date NOT NULL,
                    BellyOrderId int NOT NULL,
                    BellyUnitIndex int NOT NULL CONSTRAINT DF_BellyAutoGroupOptOuts_BellyUnitIndex DEFAULT (1),
                    BellyOrderItemId int NULL,
                    BellyScheduleId int NULL,
                    CreatedBy nvarchar(150) NOT NULL,
                    CreatedAt datetime2 NOT NULL CONSTRAINT DF_BellyAutoGroupOptOuts_CreatedAt DEFAULT (SYSUTCDATETIME())
                );
            END;

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'UQ_BellyAutoGroupOptOuts_Date_Belly'
                  AND object_id = OBJECT_ID(N'BellyAutoGroupOptOuts'))
                CREATE UNIQUE INDEX UQ_BellyAutoGroupOptOuts_Date_Belly
                    ON BellyAutoGroupOptOuts (ScheduleDate, BellyOrderId, BellyUnitIndex);

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'IX_BellyAutoGroupOptOuts_Date_Branch'
                  AND object_id = OBJECT_ID(N'BellyAutoGroupOptOuts'))
                CREATE INDEX IX_BellyAutoGroupOptOuts_Date_Branch
                    ON BellyAutoGroupOptOuts (ScheduleDate, BranchId);
            """);
        await transaction.CommitAsync();
    }
}
