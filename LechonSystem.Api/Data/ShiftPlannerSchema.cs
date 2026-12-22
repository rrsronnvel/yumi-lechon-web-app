using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Data;

public static class ShiftPlannerSchema
{
    public static async Task InitializeAsync(LechonDbContext context)
    {
        await using var transaction = await context.Database.BeginTransactionAsync();
        await KitchenCapacitySchema.LockAsync(context);
        await context.Database.ExecuteSqlRawAsync("""
            IF OBJECT_ID(N'DispatchCrewMembers', N'U') IS NULL
            BEGIN
                CREATE TABLE DispatchCrewMembers (
                    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_DispatchCrewMembers PRIMARY KEY,
                    FullName nvarchar(100) NOT NULL,
                    DefaultStation nvarchar(40) NOT NULL CONSTRAINT DF_DispatchCrewMembers_DefaultStation DEFAULT (N'TagaTahi'),
                    DefaultSubGroup nvarchar(40) NULL,
                    IsActive bit NOT NULL CONSTRAINT DF_DispatchCrewMembers_IsActive DEFAULT (1),
                    CreatedAt datetime2 NOT NULL CONSTRAINT DF_DispatchCrewMembers_CreatedAt DEFAULT (SYSUTCDATETIME())
                );
            END;

            IF COL_LENGTH('DispatchCrewMembers', 'DefaultSubGroup') IS NULL
                ALTER TABLE DispatchCrewMembers ADD DefaultSubGroup nvarchar(40) NULL;

            IF OBJECT_ID(N'DailyShiftSettings', N'U') IS NULL
            BEGIN
                CREATE TABLE DailyShiftSettings (
                    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_DailyShiftSettings PRIMARY KEY,
                    ScheduleDate date NOT NULL,
                    WholePigTahiMinutes int NOT NULL CONSTRAINT DF_DailyShiftSettings_WholePigTahiMinutes DEFAULT (15),
                    BellyTahiMinutes int NOT NULL CONSTRAINT DF_DailyShiftSettings_BellyTahiMinutes DEFAULT (5),
                    UpdatedBy nvarchar(100) NULL,
                    UpdatedAt datetime2 NOT NULL CONSTRAINT DF_DailyShiftSettings_UpdatedAt DEFAULT (SYSUTCDATETIME())
                );
            END;

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'UQ_DailyShiftSettings_ScheduleDate'
                  AND object_id = OBJECT_ID(N'DailyShiftSettings'))
                CREATE UNIQUE INDEX UQ_DailyShiftSettings_ScheduleDate
                    ON DailyShiftSettings (ScheduleDate);

            IF OBJECT_ID(N'DailyShiftBlocks', N'U') IS NULL
            BEGIN
                CREATE TABLE DailyShiftBlocks (
                    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_DailyShiftBlocks PRIMARY KEY,
                    ScheduleDate date NOT NULL,
                    Label nvarchar(80) NOT NULL,
                    StartOffsetMinutes int NOT NULL,
                    EndOffsetMinutes int NOT NULL,
                    SortOrder int NOT NULL CONSTRAINT DF_DailyShiftBlocks_SortOrder DEFAULT (0),
                    Notes nvarchar(250) NULL
                );
            END;

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'IX_DailyShiftBlocks_ScheduleDate'
                  AND object_id = OBJECT_ID(N'DailyShiftBlocks'))
                CREATE INDEX IX_DailyShiftBlocks_ScheduleDate
                    ON DailyShiftBlocks (ScheduleDate, SortOrder);

            IF OBJECT_ID(N'DailyShiftAssignments', N'U') IS NULL
            BEGIN
                CREATE TABLE DailyShiftAssignments (
                    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_DailyShiftAssignments PRIMARY KEY,
                    ShiftBlockId int NOT NULL
                        CONSTRAINT FK_DailyShiftAssignments_ShiftBlockId
                        FOREIGN KEY REFERENCES DailyShiftBlocks (Id) ON DELETE CASCADE,
                    CrewMemberId int NOT NULL
                        CONSTRAINT FK_DailyShiftAssignments_CrewMemberId
                        FOREIGN KEY REFERENCES DispatchCrewMembers (Id),
                    Station nvarchar(40) NOT NULL,
                    SubGroup nvarchar(40) NULL,
                    CustomTimeNote nvarchar(60) NULL,
                    SortOrder int NOT NULL CONSTRAINT DF_DailyShiftAssignments_SortOrder DEFAULT (0)
                );
            END;

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'IX_DailyShiftAssignments_ShiftBlockId'
                  AND object_id = OBJECT_ID(N'DailyShiftAssignments'))
                CREATE INDEX IX_DailyShiftAssignments_ShiftBlockId
                    ON DailyShiftAssignments (ShiftBlockId, Station, SortOrder);
            """);
        await transaction.CommitAsync();
    }
}
