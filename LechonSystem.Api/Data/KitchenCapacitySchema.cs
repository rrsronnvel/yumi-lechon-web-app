using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Data;

public static class KitchenCapacitySchema
{
    public static async Task InitializeAsync(LechonDbContext context)
    {
        await using var transaction = await context.Database.BeginTransactionAsync();
        await LockAsync(context);
        await context.Database.ExecuteSqlRawAsync("""
            IF OBJECT_ID(N'KitchenBranches', N'U') IS NULL
            BEGIN
                CREATE TABLE KitchenBranches (
                    Id int IDENTITY PRIMARY KEY,
                    Code nvarchar(50) NOT NULL UNIQUE,
                    Name nvarchar(100) NOT NULL,
                    TotalPits int NOT NULL DEFAULT (14),
                    SafeBelliesPerPit int NOT NULL DEFAULT (3),
                    MaxSqueezeBelliesPerPit int NOT NULL DEFAULT (4),
                    PostDepartureBufferMinutes int NOT NULL DEFAULT (0),
                    IsActive bit NOT NULL DEFAULT (0),
                    IsDefault bit NOT NULL DEFAULT (0)
                );
            END;
            IF COL_LENGTH('KitchenBranches', 'AllowBellyPiggybackOnSmallMedium') IS NULL
                ALTER TABLE KitchenBranches ADD AllowBellyPiggybackOnSmallMedium bit NOT NULL
                    CONSTRAINT DF_KitchenBranches_AllowBellyPiggybackOnSmallMedium DEFAULT (1);
            IF COL_LENGTH('KitchenBranches', 'EarliestSalangTime') IS NULL
                ALTER TABLE KitchenBranches ADD EarliestSalangTime nvarchar(10) NOT NULL
                    CONSTRAINT DF_KitchenBranches_EarliestSalangTime DEFAULT (N'03:00');
            IF COL_LENGTH('KitchenBranches', 'PeakOvenEnabled') IS NULL
            BEGIN
                ALTER TABLE KitchenBranches ADD PeakOvenEnabled bit NOT NULL
                    CONSTRAINT DF_KitchenBranches_PeakOvenEnabled DEFAULT (0);
                EXEC(N'UPDATE KitchenBranches SET PeakOvenEnabled = 1 WHERE Code = N''CARMONA''');
            END;
            IF COL_LENGTH('KitchenBranches', 'PeakOvenBellyCapacity') IS NULL
                ALTER TABLE KitchenBranches ADD PeakOvenBellyCapacity int NOT NULL
                    CONSTRAINT DF_KitchenBranches_PeakOvenBellyCapacity DEFAULT (10);
            IF COL_LENGTH('OrderItemSchedules', 'CookingStationOverride') IS NULL
                ALTER TABLE OrderItemSchedules ADD CookingStationOverride nvarchar(20) NULL;
            IF OBJECT_ID(N'KitchenBatchPresets', N'U') IS NULL
            BEGIN
                CREATE TABLE KitchenBatchPresets (
                    Id int IDENTITY PRIMARY KEY,
                    BranchCode nvarchar(50) NOT NULL,
                    ScheduleType nvarchar(50) NOT NULL,
                    BatchCode nvarchar(50) NOT NULL,
                    Label nvarchar(100) NOT NULL,
                    StartTime time NOT NULL,
                    EndTime time NOT NULL,
                    AnchorTime time NOT NULL,
                    MaxPits int NOT NULL DEFAULT (14),
                    IsActive bit NOT NULL DEFAULT (1),
                    SortOrder int NOT NULL,
                    CONSTRAINT UQ_KitchenBatchPresets_Branch_Batch UNIQUE (BranchCode, BatchCode)
                );
            END;
            IF COL_LENGTH('Orders', 'KitchenBranch') IS NULL
                ALTER TABLE Orders ADD KitchenBranch nvarchar(50) NOT NULL
                    CONSTRAINT DF_Orders_KitchenBranch DEFAULT (N'CARMONA');
            IF COL_LENGTH('Orders', 'KitchenBatchCode') IS NULL
                ALTER TABLE Orders ADD KitchenBatchCode nvarchar(50) NULL;
            IF COL_LENGTH('Orders', 'CapacityOverrideApproved') IS NULL
                ALTER TABLE Orders ADD CapacityOverrideApproved bit NOT NULL
                    CONSTRAINT DF_Orders_CapacityOverrideApproved DEFAULT (0);
            IF COL_LENGTH('Orders', 'CapacityOverrideReason') IS NULL
                ALTER TABLE Orders ADD CapacityOverrideReason nvarchar(250) NULL;
            """);
        await context.Database.ExecuteSqlRawAsync("""
            IF NOT EXISTS (SELECT 1 FROM KitchenBranches WHERE Code = N'CARMONA')
                INSERT INTO KitchenBranches (Code, Name, IsActive, IsDefault, PeakOvenEnabled)
                VALUES (N'CARMONA', N'Carmona', 1, 1, 1);
            IF NOT EXISTS (SELECT 1 FROM KitchenBranches WHERE Code = N'SILANG')
                INSERT INTO KitchenBranches (Code, Name, IsActive, IsDefault)
                VALUES (N'SILANG', N'Silang', 0, 0);

            INSERT INTO KitchenBatchPresets
                (BranchCode, ScheduleType, BatchCode, Label, StartTime, EndTime, AnchorTime, SortOrder)
            SELECT branch.Code, s.ScheduleType, s.BatchCode, s.Label, s.StartTime, s.EndTime, s.AnchorTime, s.SortOrder
            FROM (VALUES
                (N'PeakHoliday', N'PEAK_B1', N'7 AM',  '00:00', '08:30', '07:00', 1),
                (N'PeakHoliday', N'PEAK_B2', N'10 AM', '08:31', '12:00', '10:00', 2),
                (N'PeakHoliday', N'PEAK_B3', N'2 PM',  '12:01', '15:30', '14:00', 3),
                (N'PeakHoliday', N'PEAK_B4', N'5 PM',  '15:31', '18:30', '17:00', 4),
                (N'PeakHoliday', N'PEAK_B5', N'8 PM',  '18:31', '23:59', '20:00', 5),
                (N'Weekend', N'WKND_B1', N'7 AM',  '00:00', '09:59', '07:00', 1),
                (N'Weekend', N'WKND_B2', N'10 AM', '10:00', '12:59', '10:00', 2),
                (N'Weekend', N'WKND_B3', N'2 PM',  '13:00', '15:59', '14:00', 3),
                (N'Weekend', N'WKND_B4', N'5 PM',  '16:00', '23:59', '17:00', 4)
            ) s(ScheduleType, BatchCode, Label, StartTime, EndTime, AnchorTime, SortOrder)
            CROSS JOIN KitchenBranches branch
            WHERE (branch.Code = N'CARMONA' OR NOT EXISTS (
                SELECT 1 FROM KitchenBatchPresets configured
                WHERE configured.BranchCode = branch.Code AND configured.ScheduleType = s.ScheduleType
            ))
            AND NOT EXISTS (
                SELECT 1 FROM KitchenBatchPresets b
                WHERE b.BranchCode = branch.Code AND b.BatchCode = s.BatchCode
            );

            -- Match only the previous default labels/anchors, keeping CMS-edited schedules and other settings.
            UPDATE b
            SET Label = s.NewLabel, AnchorTime = s.NewAnchor
            FROM KitchenBatchPresets b
            JOIN (VALUES
                (N'PeakHoliday', N'PEAK_B1', N'Batch 1 (7:00 AM)',  '07:00', N'7 AM',  '07:00'),
                (N'PeakHoliday', N'PEAK_B2', N'Batch 2 (10:00 AM)', '10:00', N'10 AM', '10:00'),
                (N'PeakHoliday', N'PEAK_B3', N'Batch 3 (2:00 PM)',  '14:00', N'2 PM',  '14:00'),
                (N'PeakHoliday', N'PEAK_B4', N'Batch 4 (5:00 PM)',  '17:00', N'5 PM',  '17:00'),
                (N'PeakHoliday', N'PEAK_B5', N'Batch 5 (8:00 PM)',  '20:00', N'8 PM',  '20:00'),
                (N'Weekend', N'WKND_B1', N'Slot 1 (7:00 AM – 9:00 AM)',   '08:00', N'7 AM',  '07:00'),
                (N'Weekend', N'WKND_B2', N'Slot 2 (10:00 AM – 12:00 PM)', '11:00', N'10 AM', '10:00'),
                (N'Weekend', N'WKND_B3', N'Slot 3 (1:00 PM – 3:00 PM)',   '14:00', N'2 PM',  '14:00'),
                (N'Weekend', N'WKND_B4', N'Slot 4 (4:00 PM – 6:00 PM)',   '17:00', N'5 PM',  '17:00')
            ) s(ScheduleType, BatchCode, OldLabel, OldAnchor, NewLabel, NewAnchor)
                ON b.ScheduleType = s.ScheduleType AND b.BatchCode = s.BatchCode
                AND b.Label COLLATE Latin1_General_100_BIN2 = s.OldLabel
                AND b.AnchorTime = CONVERT(time, s.OldAnchor)
                AND CONVERT(time, s.NewAnchor) BETWEEN b.StartTime AND b.EndTime;
            """);
        await transaction.CommitAsync();
    }

    public static Task LockAsync(LechonDbContext context) =>
        !context.Database.IsSqlServer()
            ? Task.CompletedTask
            : context.Database.ExecuteSqlRawAsync("""
        DECLARE @lock int;
        EXEC @lock = sys.sp_getapplock @Resource = N'LechonKitchenCapacity', @LockMode = N'Exclusive',
            @LockOwner = N'Transaction', @LockTimeout = 15000;
        IF @lock < 0 THROW 51001, 'Kitchen capacity is busy. Please retry.', 1;
        """);
}
