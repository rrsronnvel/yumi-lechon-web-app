using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Data;

public static class LiveFloorSchema
{
    public static async Task InitializeAsync(LechonDbContext context)
    {
        await using var transaction = await context.Database.BeginTransactionAsync();
        await KitchenCapacitySchema.LockAsync(context);
        await context.Database.ExecuteSqlRawAsync("""
            IF COL_LENGTH('OrderItemSchedules', 'FloorStage') IS NULL
                ALTER TABLE OrderItemSchedules ADD FloorStage nvarchar(32) NOT NULL
                    CONSTRAINT DF_OrderItemSchedules_FloorStage DEFAULT ('Queued') WITH VALUES;

            IF COL_LENGTH('OrderItemSchedules', 'AssignedPitNumber') IS NULL
                ALTER TABLE OrderItemSchedules ADD AssignedPitNumber int NULL;

            IF COL_LENGTH('OrderItemSchedules', 'IsPeakOvenFloor') IS NULL
                ALTER TABLE OrderItemSchedules ADD IsPeakOvenFloor bit NOT NULL
                    CONSTRAINT DF_OrderItemSchedules_IsPeakOvenFloor DEFAULT (0) WITH VALUES;

            IF COL_LENGTH('OrderItemSchedules', 'FloorTagCode') IS NULL
                ALTER TABLE OrderItemSchedules ADD FloorTagCode nvarchar(16) NULL;

            IF COL_LENGTH('OrderItemSchedules', 'IsRushTag') IS NULL
                ALTER TABLE OrderItemSchedules ADD IsRushTag bit NOT NULL
                    CONSTRAINT DF_OrderItemSchedules_IsRushTag DEFAULT (0) WITH VALUES;

            IF COL_LENGTH('OrderItemSchedules', 'TahiActualStartedAt') IS NULL
                ALTER TABLE OrderItemSchedules ADD TahiActualStartedAt datetime2 NULL;

            IF COL_LENGTH('OrderItemSchedules', 'WaitingForSalangAt') IS NULL
                ALTER TABLE OrderItemSchedules ADD WaitingForSalangAt datetime2 NULL;

            IF COL_LENGTH('OrderItemSchedules', 'SalangActualStartedAt') IS NULL
                ALTER TABLE OrderItemSchedules ADD SalangActualStartedAt datetime2 NULL;

            IF COL_LENGTH('OrderItemSchedules', 'PackingActualStartedAt') IS NULL
                ALTER TABLE OrderItemSchedules ADD PackingActualStartedAt datetime2 NULL;

            IF COL_LENGTH('OrderItemSchedules', 'FinishedActualAt') IS NULL
                ALTER TABLE OrderItemSchedules ADD FinishedActualAt datetime2 NULL;

            IF COL_LENGTH('OrderItemSchedules', 'DispatchedOutAt') IS NULL
                ALTER TABLE OrderItemSchedules ADD DispatchedOutAt datetime2 NULL;

            IF COL_LENGTH('OrderItemSchedules', 'FloorUpdatedAt') IS NULL
                ALTER TABLE OrderItemSchedules ADD FloorUpdatedAt datetime2 NULL;

            IF COL_LENGTH('OrderItemSchedules', 'FloorUpdatedBy') IS NULL
                ALTER TABLE OrderItemSchedules ADD FloorUpdatedBy nvarchar(100) NULL;

            IF OBJECT_ID(N'DailyFloorTagLocks', N'U') IS NULL
            BEGIN
                CREATE TABLE DailyFloorTagLocks (
                    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_DailyFloorTagLocks PRIMARY KEY,
                    ScheduleDate date NOT NULL,
                    BranchId int NOT NULL CONSTRAINT DF_DailyFloorTagLocks_BranchId DEFAULT (1),
                    IsLocked bit NOT NULL CONSTRAINT DF_DailyFloorTagLocks_IsLocked DEFAULT (0),
                    LockedAt datetime2 NULL,
                    LockedBy nvarchar(100) NULL,
                    NextRushNumber int NOT NULL CONSTRAINT DF_DailyFloorTagLocks_NextRushNumber DEFAULT (1)
                );
            END;

            IF NOT EXISTS (
                SELECT 1 FROM sys.indexes
                WHERE name = N'UQ_DailyFloorTagLocks_Date_Branch'
                  AND object_id = OBJECT_ID(N'DailyFloorTagLocks'))
                CREATE UNIQUE INDEX UQ_DailyFloorTagLocks_Date_Branch
                    ON DailyFloorTagLocks (ScheduleDate, BranchId);
            """);
        await transaction.CommitAsync();
    }
}
