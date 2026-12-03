using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Data;

public static class SalesAdminSchema
{
    public static async Task InitializeAsync(LechonDbContext context)
    {
        await using var transaction = await context.Database.BeginTransactionAsync();
        await LockAsync(context);

        // Seeding with table creation preserves CMS renames and deactivations on restart.
        await context.Database.ExecuteSqlRawAsync("""
            IF OBJECT_ID(N'dbo.SalesAdmins', N'U') IS NULL
            BEGIN
                CREATE TABLE dbo.SalesAdmins (
                    Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_SalesAdmins PRIMARY KEY,
                    Name nvarchar(64) NOT NULL,
                    AliasesCsv nvarchar(1024) NULL,
                    IsActive bit NOT NULL,
                    SortOrder int NOT NULL
                );

                INSERT INTO dbo.SalesAdmins (Name, AliasesCsv, IsActive, SortOrder)
                VALUES (N'Ericka', N'Erica,ERICKA', 1, 10),
                       (N'Michael', N'MICHAEL', 1, 20),
                       (N'Kyla', N'KYLA', 1, 30),
                       (N'Robi', N'Robi Alinas (@alinas),ROBI', 1, 40),
                       (N'Cristel', N'Cristel Cashier (@ishtelcashier),CRISTEL', 1, 50);
            END;
            """);

        // Repair only the known legacy spellings still owned by the original roster name.
        await context.Database.ExecuteSqlRawAsync("""
            UPDATE orders
            SET AssistedByAdmin = variants.Name
            FROM dbo.Orders orders
            INNER JOIN (VALUES (N'ERICKA', N'Ericka'), (N'ERICA', N'Ericka'),
                               (N'MICHAEL', N'Michael'), (N'KYLA', N'Kyla')) variants (Alias, Name)
                ON UPPER(TRIM(orders.AssistedByAdmin COLLATE Latin1_General_100_CI_AS))
                   COLLATE Latin1_General_100_BIN2 = variants.Alias
            INNER JOIN dbo.SalesAdmins admin ON admin.Name COLLATE Latin1_General_100_BIN2 = variants.Name
            WHERE (orders.AssistedByAdmin COLLATE Latin1_General_100_BIN2 <> variants.Name
                   OR DATALENGTH(orders.AssistedByAdmin) <> DATALENGTH(variants.Name))
              AND (UPPER(admin.Name COLLATE Latin1_General_100_CI_AS) COLLATE Latin1_General_100_BIN2 = variants.Alias
                   OR EXISTS (SELECT 1 FROM STRING_SPLIT(admin.AliasesCsv, N',') alias
                              WHERE UPPER(TRIM(alias.value COLLATE Latin1_General_100_CI_AS))
                                    COLLATE Latin1_General_100_BIN2 = variants.Alias));
            """);

        await transaction.CommitAsync();
    }

    public static Task LockAsync(LechonDbContext context) => context.Database.ExecuteSqlRawAsync("""
        DECLARE @lock int;
        EXEC @lock = sys.sp_getapplock @Resource = N'LechonSalesAdmins', @LockMode = N'Exclusive',
            @LockOwner = N'Transaction', @LockTimeout = 15000;
        IF @lock < 0 THROW 51003, 'The sales admin roster is busy. Please retry.', 1;
        """);
}
