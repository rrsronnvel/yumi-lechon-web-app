using Microsoft.EntityFrameworkCore;
using LechonSystem.Api.Data;
using LechonSystem.Api.Services;
using LechonSystem.Api.Interfaces;
using LechonSystem.Api.Models;
using LechonSystem.Api.Common;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.IdentityModel.Tokens;
using System.IO.Compression;
using System.Text;

var builder = WebApplication.CreateBuilder(args);

builder.Configuration
    .AddJsonFile(Path.Combine(AppContext.BaseDirectory, "appsettings.json"), optional: true)
    .AddJsonFile(Path.Combine(AppContext.BaseDirectory, $"appsettings.{builder.Environment.EnvironmentName}.json"), optional: true);

// ==========================================
// PHASE 1: THE CONFIGURATION MIXING BOWL
// All 'builder.Services' must stay up here!
// ==========================================

var connectionString = builder.Configuration.GetConnectionString("DefaultConnection");
builder.Services.AddDbContext<LechonDbContext>(options =>
    options.UseSqlServer(connectionString));

builder.Services.AddScoped<IOrderService, OrderService>();
builder.Services.AddScoped<ISchedulingService, SchedulingService>();
builder.Services.AddScoped<ILiveFloorService, LiveFloorService>();
builder.Services.AddScoped<SplitRiderService>();
builder.Services.AddScoped<KitchenCapacityService>();
builder.Services.AddScoped<IInventoryService, InventoryService>();
builder.Services.AddScoped<IDashboardService, DashboardService>();
builder.Services.AddScoped<IRoastingService, RoastingService>();
builder.Services.AddScoped<ILogisticsService, LogisticsService>();
builder.Services.AddScoped<PaymentService>();
builder.Services.AddScoped<IProcurementService, ProcurementService>();
builder.Services.AddScoped<IAnalyticsService, AnalyticsService>();
builder.Services.AddScoped<IReportService, ReportService>();
builder.Services.AddScoped<SalesAdminService>();
builder.Services.AddScoped<INotificationSender, SmsNotificationService>();
builder.Services.AddScoped<ICmsService, CmsService>();
builder.Services.AddHttpClient();
builder.Services.AddScoped<IAiIntakeParserService, AiIntakeParserService>();
builder.Services.AddScoped<ICustomerService, CustomerService>();

// 🟢 MOVE CORS CONFIGURATION HERE (Before builder.Build)
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowReactApp",
        policy =>
        {
            policy.AllowAnyOrigin()
                  .AllowAnyHeader()
                  .AllowAnyMethod()
                  .WithExposedHeaders(
                      "X-Promo-Resolved-Scope",
                      "X-Promo-Is-Peak-Date",
                      "X-Promo-Default-No-Freebies-Discount");
        });
});

builder.Services.AddControllers().AddJsonOptions(options =>
{
    options.JsonSerializerOptions.ReferenceHandler = System.Text.Json.Serialization.ReferenceHandler.IgnoreCycles;
    options.JsonSerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter());
});

builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<IAuthService, AuthService>();
builder.Services.AddScoped<IUserService, UserService>();
builder.Services.AddScoped<IExpenseService, ExpenseService>();

var jwtKey = builder.Configuration["Jwt:Key"]!;
builder.Services.AddAuthentication(options =>
{
    options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
    options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
})
.AddJwtBearer(options =>
{
    options.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true,
        ValidateAudience = true,
        ValidateLifetime = true,
        ValidateIssuerSigningKey = true,
        ValidIssuer = builder.Configuration["Jwt:Issuer"],
        ValidAudience = builder.Configuration["Jwt:Audience"],
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey)),
        ClockSkew = TimeSpan.Zero
    };
    options.Events = new JwtBearerEvents
    {
        OnTokenValidated = async context =>
        {
            var principal = context.Principal;
            var claimedRole = principal?.FindFirst(System.Security.Claims.ClaimTypes.Role)?.Value;
            if (!int.TryParse(principal?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value, out var id))
            {
                context.Fail("The session does not identify a staff account.");
                return;
            }

            var db = context.HttpContext.RequestServices.GetRequiredService<LechonDbContext>();
            var currentRole = await db.Users.AsNoTracking().Where(user => user.Id == id && user.IsActive)
                .Select(user => user.Role).SingleOrDefaultAsync(context.HttpContext.RequestAborted);
            if (currentRole == null || currentRole != claimedRole)
                context.Fail("The staff account changed. Sign in again.");
        }
    };

});
builder.Services.AddAuthorization();

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();
builder.Services.AddOpenApi();

builder.Services.AddResponseCompression(options =>
{
    options.EnableForHttps = true;
    options.Providers.Add<BrotliCompressionProvider>();
    options.Providers.Add<GzipCompressionProvider>();
    options.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat(new[]
    {
        "application/json",
        "application/json; charset=utf-8"
    });
});
builder.Services.Configure<BrotliCompressionProviderOptions>(options =>
{
    options.Level = CompressionLevel.Fastest;
});
builder.Services.Configure<GzipCompressionProviderOptions>(options =>
{
    options.Level = CompressionLevel.Fastest;
});

// ==========================================
// THE POINT OF NO RETURN
// This bakes the services container permanently
// ==========================================
var app = builder.Build(); 

// ==========================================
// STARTUP DATA REPAIR: Backfill 0.00 OrderItem prices
// ==========================================
if (!builder.Configuration.GetValue<bool>("SkipDatabaseStartup"))
{
    using var scope = app.Services.CreateScope();
    var context = scope.ServiceProvider.GetRequiredService<LechonDbContext>();
    await context.Database.ExecuteSqlRawAsync(@"
        IF COL_LENGTH('Orders', 'RemittanceVariance') IS NULL
            ALTER TABLE Orders ADD RemittanceVariance decimal(18,2) NOT NULL
                CONSTRAINT DF_Orders_RemittanceVariance DEFAULT (0) WITH VALUES;

        IF COL_LENGTH('Orders', 'RemittanceVarianceNote') IS NULL
            ALTER TABLE Orders ADD RemittanceVarianceNote nvarchar(300) NULL;

        IF COL_LENGTH('Orders', 'RiderShortageCollected') IS NULL
            ALTER TABLE Orders ADD RiderShortageCollected bit NOT NULL
                CONSTRAINT DF_Orders_RiderShortageCollected DEFAULT (0) WITH VALUES;

        IF COL_LENGTH('Orders', 'RiderShortageCollectedAt') IS NULL
            ALTER TABLE Orders ADD RiderShortageCollectedAt datetime2 NULL;

        IF COL_LENGTH('Orders', 'RiderShortageCollectedBy') IS NULL
            ALTER TABLE Orders ADD RiderShortageCollectedBy nvarchar(150) NULL;
    ");
    await KitchenCapacitySchema.InitializeAsync(context);
    await SplitRiderSchema.InitializeAsync(context);
    await PiggybackSchema.InitializeAsync(context);
    await LiveFloorSchema.InitializeAsync(context);

    // Additive expense-ledger schema. Every guard is idempotent so startup can
    // safely upgrade an existing database without deleting or replacing records.
    await context.Database.ExecuteSqlRawAsync(@"
        IF OBJECT_ID(N'Expenses', N'U') IS NULL
        BEGIN
            CREATE TABLE Expenses (
                Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_Expenses PRIMARY KEY
            );
        END;

        IF COL_LENGTH('Expenses', 'Id') IS NULL
            ALTER TABLE Expenses ADD Id int IDENTITY(1,1) NOT NULL;

        IF NOT EXISTS (
            SELECT 1 FROM sys.key_constraints
            WHERE [type] = 'PK'
              AND parent_object_id = OBJECT_ID(N'Expenses'))
            ALTER TABLE Expenses ADD CONSTRAINT PK_Expenses PRIMARY KEY (Id);

        IF COL_LENGTH('Expenses', 'ExpenseDate') IS NULL
            ALTER TABLE Expenses ADD ExpenseDate datetime2 NOT NULL
                CONSTRAINT DF_Expenses_ExpenseDate DEFAULT ('2000-01-01') WITH VALUES;

        IF COL_LENGTH('Expenses', 'Category') IS NULL
            ALTER TABLE Expenses ADD Category nvarchar(100) NOT NULL
                CONSTRAINT DF_Expenses_Category DEFAULT (N'Others') WITH VALUES;

        IF COL_LENGTH('Expenses', 'CostType') IS NULL
            ALTER TABLE Expenses ADD CostType nvarchar(20) NOT NULL
                CONSTRAINT DF_Expenses_CostType DEFAULT (N'OPEX') WITH VALUES;

        IF COL_LENGTH('Expenses', 'ItemDescription') IS NULL
            ALTER TABLE Expenses ADD ItemDescription nvarchar(250) NOT NULL
                CONSTRAINT DF_Expenses_ItemDescription DEFAULT (N'Unspecified expense') WITH VALUES;

        IF COL_LENGTH('Expenses', 'Quantity') IS NULL
            ALTER TABLE Expenses ADD Quantity decimal(18,2) NULL;

        IF COL_LENGTH('Expenses', 'Unit') IS NULL
            ALTER TABLE Expenses ADD Unit nvarchar(50) NULL;

        IF COL_LENGTH('Expenses', 'UnitCost') IS NULL
            ALTER TABLE Expenses ADD UnitCost decimal(18,2) NULL;

        IF COL_LENGTH('Expenses', 'TotalCost') IS NULL
            ALTER TABLE Expenses ADD TotalCost decimal(18,2) NOT NULL
                CONSTRAINT DF_Expenses_TotalCost DEFAULT (0) WITH VALUES;

        IF COL_LENGTH('Expenses', 'PaymentMethod') IS NULL
            ALTER TABLE Expenses ADD PaymentMethod nvarchar(50) NOT NULL
                CONSTRAINT DF_Expenses_PaymentMethod DEFAULT (N'Cash') WITH VALUES;

        IF COL_LENGTH('Expenses', 'Remarks') IS NULL
            ALTER TABLE Expenses ADD Remarks nvarchar(500) NULL;

        IF COL_LENGTH('Expenses', 'EncodedBy') IS NULL
            ALTER TABLE Expenses ADD EncodedBy nvarchar(128) NOT NULL
                CONSTRAINT DF_Expenses_EncodedBy DEFAULT (N'System') WITH VALUES;

        IF COL_LENGTH('Expenses', 'CreatedAt') IS NULL
            ALTER TABLE Expenses ADD CreatedAt datetime2 NOT NULL
                CONSTRAINT DF_Expenses_CreatedAt DEFAULT (SYSUTCDATETIME()) WITH VALUES;

        IF NOT EXISTS (
            SELECT 1 FROM sys.indexes
            WHERE name = N'IX_Expenses_ExpenseDate'
              AND object_id = OBJECT_ID(N'Expenses'))
            CREATE INDEX IX_Expenses_ExpenseDate ON Expenses (ExpenseDate);
    ");

    // Additive seasonal-promo schema. No existing order, customer, inventory,
    // expense, or CMS data is deleted or overwritten by this startup upgrade.
    await context.Database.ExecuteSqlRawAsync(@"
        IF OBJECT_ID('PromoPackages', 'U') IS NULL
        BEGIN
            CREATE TABLE PromoPackages (
                Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_PromoPackages PRIMARY KEY,
                Code nvarchar(100) NOT NULL,
                GroupName nvarchar(100) NOT NULL,
                Name nvarchar(200) NOT NULL,
                Description nvarchar(1000) NULL,
                SeasonScope nvarchar(50) NOT NULL,
                DiscountAmount decimal(18,2) NOT NULL CONSTRAINT DF_PromoPackages_DiscountAmount DEFAULT (0),
                IncludedItemsJson nvarchar(max) NOT NULL CONSTRAINT DF_PromoPackages_IncludedItemsJson DEFAULT (N'{{}}'),
                AllowOnPeakDates bit NOT NULL CONSTRAINT DF_PromoPackages_AllowOnPeakDates DEFAULT (0),
                IsActive bit NOT NULL CONSTRAINT DF_PromoPackages_IsActive DEFAULT (1),
                SortOrder int NOT NULL CONSTRAINT DF_PromoPackages_SortOrder DEFAULT (0)
            );
        END;

        IF NOT EXISTS (
            SELECT 1 FROM sys.indexes
            WHERE name = N'IX_PromoPackages_Code'
              AND object_id = OBJECT_ID(N'PromoPackages'))
            CREATE UNIQUE INDEX IX_PromoPackages_Code ON PromoPackages (Code);

        IF COL_LENGTH('PromoPackages', 'StartDate') IS NULL
            ALTER TABLE PromoPackages ADD StartDate date NULL;

        IF COL_LENGTH('PromoPackages', 'EndDate') IS NULL
            ALTER TABLE PromoPackages ADD EndDate date NULL;

        IF COL_LENGTH('Orders', 'PromoPackageCode') IS NULL
            ALTER TABLE Orders ADD PromoPackageCode nvarchar(100) NULL;

        IF COL_LENGTH('Orders', 'PromoPackageLabel') IS NULL
            ALTER TABLE Orders ADD PromoPackageLabel nvarchar(200) NULL;

        IF OBJECT_ID(N'PromoPackages', N'U') IS NOT NULL
        BEGIN
            IF EXISTS (
                SELECT 1 FROM sys.columns
                WHERE object_id = OBJECT_ID(N'PromoPackages') AND name = N'GroupName'
                  AND (TYPE_NAME(user_type_id) <> N'nvarchar' OR max_length <> 200))
                ALTER TABLE PromoPackages ALTER COLUMN GroupName nvarchar(100) NOT NULL;
            IF EXISTS (
                SELECT 1 FROM sys.columns
                WHERE object_id = OBJECT_ID(N'PromoPackages') AND name = N'Name'
                  AND (TYPE_NAME(user_type_id) <> N'nvarchar' OR max_length <> 400))
                ALTER TABLE PromoPackages ALTER COLUMN Name nvarchar(200) NOT NULL;
            IF EXISTS (
                SELECT 1 FROM sys.columns
                WHERE object_id = OBJECT_ID(N'PromoPackages') AND name = N'Description'
                  AND (TYPE_NAME(user_type_id) <> N'nvarchar' OR max_length <> 2000))
                ALTER TABLE PromoPackages ALTER COLUMN Description nvarchar(1000) NULL;
        END;

        IF EXISTS (
            SELECT 1 FROM sys.columns
            WHERE object_id = OBJECT_ID(N'Orders') AND name = N'PromoPackageLabel'
              AND (TYPE_NAME(user_type_id) <> N'nvarchar' OR max_length <> 400))
            ALTER TABLE Orders ALTER COLUMN PromoPackageLabel nvarchar(200) NULL;
    ");

    // Seed by immutable Code only. Existing CMS customizations remain untouched.
    await PromoPackageSeed.SeedAsync(context);

    // Idempotent Unicode repair. Values are supplied as SQL parameters so the
    // peso sign and en dash are never downgraded through a varchar literal.
    var brokenPesoAmount = "?2,000";
    var correctPesoAmount = "₱2,000";
    var asciiOption3Label = "Option 3 - ₱2,000 Cash Discount";
    var canonicalOption3Label = "Option 3 – ₱2,000 Cash Discount";
    await context.Database.ExecuteSqlInterpolatedAsync($@"
        UPDATE PromoPackages
        SET Name = REPLACE(
                REPLACE(Name, {brokenPesoAmount}, {correctPesoAmount}),
                {asciiOption3Label}, {canonicalOption3Label}),
            GroupName = REPLACE(GroupName, {brokenPesoAmount}, {correctPesoAmount}),
            Description = REPLACE(Description, {brokenPesoAmount}, {correctPesoAmount})
        WHERE Name LIKE N'%' + {brokenPesoAmount} + N'%'
           OR GroupName LIKE N'%' + {brokenPesoAmount} + N'%'
           OR Name = {asciiOption3Label}
           OR Description LIKE N'%' + {brokenPesoAmount} + N'%';

        UPDATE PromoPackages
        SET Name = {canonicalOption3Label},
            Description = N'₱2,000 cash discount per Whole Lechon with one Liver Sauce.'
        WHERE Code = 'DEC_OPT3_LESS_2K';

        UPDATE PromoPackages
        SET Name = N'No Freebies (Less ₱2,000)',
            Description = N'₱2,000 cash discount per Whole Lechon with one Liver Sauce.'
        WHERE Code = 'REGULAR_LESS_2K';

        UPDATE Orders
        SET PromoPackageLabel = REPLACE(
                REPLACE(PromoPackageLabel, {brokenPesoAmount}, {correctPesoAmount}),
                {asciiOption3Label}, {canonicalOption3Label}),
            FreebiesSummary = REPLACE(FreebiesSummary, {brokenPesoAmount}, {correctPesoAmount})
        WHERE PromoPackageLabel LIKE N'%' + {brokenPesoAmount} + N'%'
           OR PromoPackageLabel LIKE N'%' + {asciiOption3Label} + N'%'
           OR FreebiesSummary LIKE N'%' + {brokenPesoAmount} + N'%';
    ");

    // Idempotent startup self-heal (Development + Production):
    // Backfill 10-dish promoCounts and complete FreebiesSummary on promo-coded
    // non-cancelled orders saved with legacy 7-key serialization (e.g. #110626-006
    // missing Fried Chicken / Shanghai / Bopis), preserving rawInnards and bellyCounts.
    {
        var allPromoPackages = await context.PromoPackages
            .AsNoTracking()
            .ToDictionaryAsync(p => p.Code, StringComparer.OrdinalIgnoreCase);

        var promoCandidateOrders = await context.Orders
            .Include(o => o.OrderItems)
                .ThenInclude(oi => oi.ItemCategory)
            .Where(o => !o.IsCancelled
                     && o.PromoPackageCode != null
                     && o.PromoPackageCode != string.Empty)
            .ToListAsync();

        var healedOrdersCount = 0;
        foreach (var candidateOrder in promoCandidateOrders)
        {
            if (string.IsNullOrWhiteSpace(candidateOrder.PromoPackageCode) ||
                string.Equals(candidateOrder.PromoPackageCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase) ||
                !allPromoPackages.TryGetValue(candidateOrder.PromoPackageCode, out var promoPkg))
            {
                continue;
            }

            if (!FreebiesHelper.HasExtendedPromoDishes(promoPkg.IncludedItemsJson) &&
                !promoPkg.Code.StartsWith("DEC_", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(promoPkg.SeasonScope, "DecemberPeak", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var (wholePigCount, bellyItems) = FreebiesHelper.ExtractOrderCategoryCounts(candidateOrder.OrderItems);
            if (FreebiesHelper.NeedsPromoSelfHeal(
                    candidateOrder,
                    promoPkg,
                    wholePigCount,
                    bellyItems,
                    out var repairedSummary,
                    out var repairedConfigJson))
            {
                candidateOrder.FreebiesSummary = repairedSummary;
                candidateOrder.FreebiesConfigJson = repairedConfigJson;
                candidateOrder.UpdatedAt = DateTime.UtcNow;
                healedOrdersCount++;
            }
        }

        if (healedOrdersCount > 0)
        {
            await context.SaveChangesAsync();
            Console.WriteLine($"[Self-Heal] Updated {healedOrdersCount} promo order(s) with complete 10-dish FreebiesConfigJson and FreebiesSummary.");
        }
    }

    // The real October ledger is compiled into the API so Development and
    // Production seed identically without requiring the source workbook.
    await October2026ExpenseSeed.SeedAsync(context);

    var accountant = await context.Users
        .FirstOrDefaultAsync(user => user.Username.ToLower() == "accountant");
    if (accountant == null)
    {
        var now = DateTime.UtcNow;
        context.Users.Add(new User
        {
            Username = "accountant",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword("accountant123"),
            FullName = "Store Accountant",
            Role = "Accountant",
            IsActive = true,
            CreatedAt = now,
            UpdatedAt = now
        });
        await context.SaveChangesAsync();
    }

    await context.Database.ExecuteSqlRawAsync(@"
        IF COL_LENGTH('Orders', 'HeldByStaffAmount') IS NULL
            ALTER TABLE Orders ADD HeldByStaffAmount decimal(18,2) NULL;

        IF COL_LENGTH('Orders', 'DigitalTransferMethod') IS NULL
            ALTER TABLE Orders ADD DigitalTransferMethod nvarchar(50) NULL;

        IF COL_LENGTH('Orders', 'DigitalTransferAmount') IS NULL
            ALTER TABLE Orders ADD DigitalTransferAmount decimal(18,2) NULL;

        IF COL_LENGTH('Orders', 'DigitalReferenceNote') IS NULL
            ALTER TABLE Orders ADD DigitalReferenceNote nvarchar(256) NULL;

        IF COL_LENGTH('Orders', 'IsDpRemittedToOwner') IS NULL
            ALTER TABLE Orders ADD IsDpRemittedToOwner bit NOT NULL
                CONSTRAINT DF_Orders_IsDpRemittedToOwner DEFAULT (0);

        IF COL_LENGTH('Orders', 'DpRemittedAt') IS NULL
            ALTER TABLE Orders ADD DpRemittedAt datetime2 NULL;

        IF COL_LENGTH('Orders', 'DpRemittedBy') IS NULL
            ALTER TABLE Orders ADD DpRemittedBy nvarchar(128) NULL;

        IF COL_LENGTH('Orders', 'AssistedByAdmin') IS NULL
            ALTER TABLE Orders ADD AssistedByAdmin nvarchar(64) NULL;

        IF COL_LENGTH('OrderItemSchedules', 'CustomWeightDisplay') IS NULL
            ALTER TABLE OrderItemSchedules ADD CustomWeightDisplay nvarchar(32) NULL;

        IF COL_LENGTH('OrderItemSchedules', 'UnitIndex') IS NULL
            ALTER TABLE OrderItemSchedules ADD UnitIndex int NOT NULL
                CONSTRAINT DF_OrderItemSchedules_UnitIndex DEFAULT (1);

        IF COL_LENGTH('OrderItemSchedules', 'UnitTotal') IS NULL
            ALTER TABLE OrderItemSchedules ADD UnitTotal int NOT NULL
                CONSTRAINT DF_OrderItemSchedules_UnitTotal DEFAULT (1);

        IF COL_LENGTH('OrderItems', 'FulfilledItemCategoryId') IS NULL
            ALTER TABLE OrderItems ADD FulfilledItemCategoryId int NULL;

        IF COL_LENGTH('PaymentLogs', 'RecordedBy') IS NULL
            ALTER TABLE PaymentLogs ADD RecordedBy nvarchar(128) NULL;

        IF COL_LENGTH('PaymentLogs', 'RecordedByRole') IS NULL
            ALTER TABLE PaymentLogs ADD RecordedByRole nvarchar(32) NULL;

        IF COL_LENGTH('PaymentLogs', 'IsRemittedToOwner') IS NULL
            ALTER TABLE PaymentLogs ADD IsRemittedToOwner bit NOT NULL
                CONSTRAINT DF_PaymentLogs_IsRemittedToOwner DEFAULT (0);

        IF COL_LENGTH('PaymentLogs', 'RemittedAt') IS NULL
            ALTER TABLE PaymentLogs ADD RemittedAt datetime2 NULL;

        IF COL_LENGTH('PaymentLogs', 'RemittedBy') IS NULL
            ALTER TABLE PaymentLogs ADD RemittedBy nvarchar(150) NULL;

        IF OBJECT_ID('KitchenPrepRequests', 'U') IS NULL
        BEGIN
            CREATE TABLE KitchenPrepRequests (
                Id INT IDENTITY(1,1) PRIMARY KEY,
                TargetDate DATETIME2 NOT NULL,
                TargetTime DATETIME2 NOT NULL,
                Category NVARCHAR(64) NOT NULL,
                RecipientOrLabel NVARCHAR(150) NOT NULL,
                ItemsJson NVARCHAR(MAX) NOT NULL,
                Remarks NVARCHAR(500) NULL,
                CreatedBy NVARCHAR(100) NOT NULL,
                CreatedAt DATETIME2 NOT NULL DEFAULT GETUTCDATE()
            );
        END
    ");

    await SalesAdminSchema.InitializeAsync(context);

    // Replace the legacy one-row-per-item index in place. The table and schedule rows are preserved.
    await context.Database.ExecuteSqlRawAsync(@"
        IF NOT EXISTS (
            SELECT 1 FROM sys.indexes
            WHERE [name] = N'IX_OrderItemSchedules_OrderItemId'
              AND object_id = OBJECT_ID(N'OrderItemSchedules'))
            CREATE UNIQUE INDEX IX_OrderItemSchedules_OrderItemId ON OrderItemSchedules (OrderItemId, UnitIndex);
        ELSE IF NOT EXISTS (
            SELECT 1 FROM sys.indexes i
            JOIN sys.index_columns c ON c.object_id = i.object_id AND c.index_id = i.index_id
            WHERE i.[name] = N'IX_OrderItemSchedules_OrderItemId'
              AND i.object_id = OBJECT_ID(N'OrderItemSchedules')
              AND c.key_ordinal = 2
              AND c.column_id = COLUMNPROPERTY(i.object_id, 'UnitIndex', 'ColumnId'))
            CREATE UNIQUE INDEX IX_OrderItemSchedules_OrderItemId ON OrderItemSchedules (OrderItemId, UnitIndex)
                WITH (DROP_EXISTING = ON);
    ");

    // Idempotent Data Carryover Migration: carry over order-level remittance to individual payment logs
    await context.Database.ExecuteSqlRawAsync(@"
        UPDATE p
        SET p.IsRemittedToOwner = 1,
            p.RemittedAt = o.DpRemittedAt,
            p.RemittedBy = o.DpRemittedBy
        FROM PaymentLogs p
        INNER JOIN Orders o ON p.OrderId = o.Id
        WHERE o.IsDpRemittedToOwner = 1
          AND p.IsRemittedToOwner = 0
          AND (o.DpRemittedAt IS NULL OR p.CreatedAt <= o.DpRemittedAt);
    ");

    // Fixed-date QA fixtures are intentionally Development-only and scoped to reserved QA records.
    if (app.Environment.IsDevelopment() && builder.Configuration.GetValue<bool>("SeedQaFixtures"))
    {
        await November15QaDataSeed.SeedAsync(context);
        await December2026PromoQaSeed.SeedAsync(context);
        await November23QaDataSeed.SeedAsync(context);
        var scheduling = scope.ServiceProvider.GetRequiredService<ISchedulingService>();
        await November25QaDataSeed.SeedAsync(context, scheduling);
        await December01CapacityV2QaSeed.SeedAsync(context, scheduling);
    }

    // Idempotent text repair only: correct known historical UTF-8/Windows-1252
    // mojibake without deleting records or changing unrelated order data.
    await context.Database.ExecuteSqlRawAsync(@"
        DECLARE @BadGift nvarchar(8) = NCHAR(240) + NCHAR(376) + NCHAR(381) + NCHAR(129);
        DECLARE @BadGiftC1 nvarchar(8) = NCHAR(240) + NCHAR(159) + NCHAR(142) + NCHAR(129);
        DECLARE @Gift nvarchar(8) = N'🎁';
        DECLARE @BadPeso nvarchar(8) = NCHAR(226) + NCHAR(8218) + NCHAR(177);
        DECLARE @BadPesoC1 nvarchar(8) = NCHAR(226) + NCHAR(130) + NCHAR(177);
        DECLARE @Peso nvarchar(8) = N'₱';

        IF COL_LENGTH('Orders', 'Remarks') IS NOT NULL
            EXEC sys.sp_executesql N'
                UPDATE Orders
                SET Remarks = REPLACE(REPLACE(REPLACE(REPLACE(Remarks,
                    @BadGift, @Gift), @BadGiftC1, @Gift), @BadPeso, @Peso), @BadPesoC1, @Peso)
                WHERE Remarks LIKE N''%'' + @BadGift + N''%''
                   OR Remarks LIKE N''%'' + @BadGiftC1 + N''%''
                   OR Remarks LIKE N''%'' + @BadPeso + N''%''
                   OR Remarks LIKE N''%'' + @BadPesoC1 + N''%'';',
                N'@BadGift nvarchar(8), @BadGiftC1 nvarchar(8), @Gift nvarchar(8), @BadPeso nvarchar(8), @BadPesoC1 nvarchar(8), @Peso nvarchar(8)',
                @BadGift, @BadGiftC1, @Gift, @BadPeso, @BadPesoC1, @Peso;

        IF COL_LENGTH('Orders', 'KitchenInstructions') IS NOT NULL
            EXEC sys.sp_executesql N'
                UPDATE Orders
                SET KitchenInstructions = REPLACE(REPLACE(REPLACE(REPLACE(KitchenInstructions,
                    @BadGift, @Gift), @BadGiftC1, @Gift), @BadPeso, @Peso), @BadPesoC1, @Peso)
                WHERE KitchenInstructions LIKE N''%'' + @BadGift + N''%''
                   OR KitchenInstructions LIKE N''%'' + @BadGiftC1 + N''%''
                   OR KitchenInstructions LIKE N''%'' + @BadPeso + N''%''
                   OR KitchenInstructions LIKE N''%'' + @BadPesoC1 + N''%'';',
                N'@BadGift nvarchar(8), @BadGiftC1 nvarchar(8), @Gift nvarchar(8), @BadPeso nvarchar(8), @BadPesoC1 nvarchar(8), @Peso nvarchar(8)',
                @BadGift, @BadGiftC1, @Gift, @BadPeso, @BadPesoC1, @Peso;

        IF COL_LENGTH('Orders', 'FreebiesSummary') IS NOT NULL
            EXEC sys.sp_executesql N'
                UPDATE Orders
                SET FreebiesSummary = REPLACE(REPLACE(REPLACE(REPLACE(FreebiesSummary,
                    @BadGift, @Gift), @BadGiftC1, @Gift), @BadPeso, @Peso), @BadPesoC1, @Peso)
                WHERE FreebiesSummary LIKE N''%'' + @BadGift + N''%''
                   OR FreebiesSummary LIKE N''%'' + @BadGiftC1 + N''%''
                   OR FreebiesSummary LIKE N''%'' + @BadPeso + N''%''
                   OR FreebiesSummary LIKE N''%'' + @BadPesoC1 + N''%'';',
                N'@BadGift nvarchar(8), @BadGiftC1 nvarchar(8), @Gift nvarchar(8), @BadPeso nvarchar(8), @BadPesoC1 nvarchar(8), @Peso nvarchar(8)',
                @BadGift, @BadGiftC1, @Gift, @BadPeso, @BadPesoC1, @Peso;

        IF COL_LENGTH('OrderItemSchedules', 'Remarks') IS NOT NULL
            EXEC sys.sp_executesql N'
                UPDATE OrderItemSchedules
                SET Remarks = REPLACE(REPLACE(REPLACE(REPLACE(Remarks,
                    @BadGift, @Gift), @BadGiftC1, @Gift), @BadPeso, @Peso), @BadPesoC1, @Peso)
                WHERE Remarks LIKE N''%'' + @BadGift + N''%''
                   OR Remarks LIKE N''%'' + @BadGiftC1 + N''%''
                   OR Remarks LIKE N''%'' + @BadPeso + N''%''
                   OR Remarks LIKE N''%'' + @BadPesoC1 + N''%'';',
                N'@BadGift nvarchar(8), @BadGiftC1 nvarchar(8), @Gift nvarchar(8), @BadPeso nvarchar(8), @BadPesoC1 nvarchar(8), @Peso nvarchar(8)',
                @BadGift, @BadGiftC1, @Gift, @BadPeso, @BadPesoC1, @Peso;
    ");

    // Non-destructive ledger reconciliation: preserve advance downpayment records
    // without inflating cached Downpayment from final Hop 2 settlement collections.
    await context.Database.ExecuteSqlRawAsync(@"
        ;WITH LedgerTotals AS (
            SELECT OrderId, SUM(Amount) AS TotalPaid
            FROM PaymentLogs
            WHERE Status = 1 AND ISNULL(IsVoided, 0) = 0
              AND GatewayReferenceId NOT LIKE 'OWNER_%'
              AND GatewayReferenceId NOT LIKE 'QR_SETTLE_%'
              AND GatewayReferenceId NOT LIKE '%_ORDER_%'
            GROUP BY OrderId
        )
        INSERT INTO OrderAuditLogs
            (OrderId, ActionType, Changes, ChangedBy, Timestamp, CreatedAt, UpdatedAt)
        SELECT o.Id,
               N'Payment Ledger Reconciled',
               CONCAT(N'[Payment Ledger Reconciled] Active advance payment records total ₱',
                      CONVERT(varchar(32), CAST(lt.TotalPaid AS decimal(18,2))),
                      N'; previous cached total was ₱',
                      CONVERT(varchar(32), CAST(o.Downpayment AS decimal(18,2))), N'.'),
               N'System Startup Repair',
               GETUTCDATE(),
               GETUTCDATE(),
               NULL
        FROM Orders o
        INNER JOIN LedgerTotals lt ON lt.OrderId = o.Id
        WHERE lt.TotalPaid > o.Downpayment;

        ;WITH LedgerTotals AS (
            SELECT OrderId, SUM(Amount) AS TotalPaid
            FROM PaymentLogs
            WHERE Status = 1 AND ISNULL(IsVoided, 0) = 0
              AND GatewayReferenceId NOT LIKE 'OWNER_%'
              AND GatewayReferenceId NOT LIKE 'QR_SETTLE_%'
              AND GatewayReferenceId NOT LIKE '%_ORDER_%'
            GROUP BY OrderId
        )
        UPDATE o
        SET o.Downpayment = lt.TotalPaid,
            o.UpdatedAt = GETUTCDATE()
        FROM Orders o
        INNER JOIN LedgerTotals lt ON lt.OrderId = o.Id
        WHERE lt.TotalPaid > o.Downpayment;

        ;WITH LedgerTotals AS (
            SELECT OrderId, SUM(Amount) AS TotalPaid
            FROM PaymentLogs
            WHERE Status = 1 AND ISNULL(IsVoided, 0) = 0
            GROUP BY OrderId
        )
        UPDATE o
        SET o.SettlementCustodyStatus = N'Uncollected',
            o.HeldByStaffMethod = NULL,
            o.HeldByStaffAmount = NULL,
            o.RiderRemittedAmount = NULL,
            o.StaffValidatedBy = NULL,
            o.StaffValidatedAt = NULL,
            o.UpdatedAt = GETUTCDATE()
        FROM Orders o
        INNER JOIN LedgerTotals lt ON lt.OrderId = o.Id
        WHERE o.SettlementCustodyStatus = N'InStaffDrawer'
          AND ISNULL(o.HeldByStaffAmount, 0) = 0
          AND ISNULL(o.DigitalTransferAmount, 0) = 0
          AND ISNULL(o.RemittanceVariance, 0) = 0
          AND o.TargetDeliveryTime >= CAST(GETDATE() AS date)
          AND lt.TotalPaid < o.GrandTotal;

        -- Self-heal: ensure Uncollected orders have HeldByStaffAmount = NULL and RiderRemittedAmount = NULL (never 0m)
        UPDATE Orders
        SET HeldByStaffAmount = NULL,
            RiderRemittedAmount = NULL
        WHERE (SettlementCustodyStatus = 'Uncollected' OR SettlementCustodyStatus IS NULL)
          AND (HeldByStaffAmount = 0 OR RiderRemittedAmount = 0);
    ");

    // Non-destructive startup repair: re-open any non-cancelled order stuck in
    // Settled status after an upgrade raised GrandTotal above verified payments
    // (preserving genuinely settled COD orders and all existing PaymentLogs).
    var reopenedSettledCount = await OrderService.ReopenStaleSettledOrdersAsync(context);
    if (reopenedSettledCount > 0)
    {
        Console.WriteLine($"[Self-Heal] Re-opened {reopenedSettledCount} upgraded order(s) stuck in Settled status with unpaid balance.");
    }

    // Non-destructive DP repair: restore advance booking downpayment (₱2,200) for Robin Evangelio #111326-901 if mutated by final pickup settlement
    await context.Database.ExecuteSqlRawAsync(@"
        UPDATE Orders
        SET Downpayment = 2200.00,
            UpdatedAt = GETUTCDATE()
        WHERE OrderReference IN ('111326-901', '#111326-901')
          AND Downpayment > 2200.00;
    ");

    await context.Database.ExecuteSqlRawAsync(@"
        UPDATE oi
        SET oi.Price = ic.BasePrice,
            oi.TotalPrice = ic.BasePrice * oi.Quantity
        FROM OrderItems oi
        INNER JOIN ItemCategories ic ON oi.ItemCategoryId = ic.Id
        INNER JOIN Orders o ON oi.OrderId = o.Id
        WHERE oi.Price = 0 AND o.IsCancelled = 0 AND o.TargetDeliveryTime >= CAST(GETDATE() AS DATE);
    ");

    var retiredTestRiderNames = new[] { "Kuya AL", "Kuya Berto", "Kuya Jun" };
    await context.Riders
        .Where(rider => retiredTestRiderNames.Contains(rider.FullName) && rider.IsActive)
        .ExecuteUpdateAsync(updates => updates.SetProperty(rider => rider.IsActive, false));

    await context.Riders
        .Where(rider => rider.FullName.ToLower() == "bdo" && rider.IsActive)
        .ExecuteUpdateAsync(updates => updates.SetProperty(rider => rider.IsActive, false));

    // Safe Data Self-Heal: Auto-heal any orders accidentally saved with Year < 2025 (e.g. 2016 typo like Jenah M. Chavez)
    await context.Database.ExecuteSqlRawAsync(@"
        UPDATE Orders
        SET TargetDeliveryTime = DATEADD(year, 2026 - YEAR(TargetDeliveryTime), TargetDeliveryTime)
        WHERE TargetDeliveryTime IS NOT NULL AND YEAR(TargetDeliveryTime) < 2025 AND IsCancelled = 0 AND IsDraft = 0;

        UPDATE Orders
        SET RiderDepartureTime = DATEADD(year, 2026 - YEAR(RiderDepartureTime), RiderDepartureTime)
        WHERE RiderDepartureTime IS NOT NULL AND YEAR(RiderDepartureTime) < 2025 AND IsCancelled = 0 AND IsDraft = 0;
    ");

    // Repair future wall-clock schedules that carry the telltale +8-hour drift.
    // This updates timestamps only; no schedule, order, or customer record is removed.
    var scheduleRepairOrders = await context.Orders
        .Include(order => order.OrderItems)
        .Where(order => !order.IsCancelled && !order.IsDraft &&
                        order.TargetDeliveryTime.HasValue &&
                        order.TargetDeliveryTime.Value >= PhilippineTime.Today)
        .ToListAsync();
    var cookingProfiles = await context.ProductCookingProfiles
        .AsNoTracking()
        .ToDictionaryAsync(profile => profile.ItemCategoryId);
    var linkSchedulePairs = await context.PiggybackPoleLinks
        .AsNoTracking()
        .Select(link => new { link.HostScheduleId, link.BellyScheduleId })
        .ToListAsync();
    var bellyGroupScheduleIds = await context.BellyPoleGroupMembers
        .AsNoTracking()
        .Where(member => member.BellyScheduleId.HasValue)
        .Select(member => member.BellyScheduleId!.Value)
        .ToListAsync();
    var linkedScheduleIds = linkSchedulePairs
        .SelectMany(pair => new[] { pair.HostScheduleId, pair.BellyScheduleId })
        .Where(id => id.HasValue)
        .Select(id => id!.Value)
        .Concat(bellyGroupScheduleIds)
        .ToHashSet();
    var scheduleRepairChanges = 0;

    foreach (var order in scheduleRepairOrders)
    {
        var target = DateTime.SpecifyKind(order.TargetDeliveryTime!.Value, DateTimeKind.Unspecified);
        var isPickupOrCourier = order.Fulfillment == FulfillmentType.Pickup ||
                                order.Fulfillment == FulfillmentType.Lalamove;
        var existingDeparture = order.RiderDepartureTime.HasValue
            ? DateTime.SpecifyKind(order.RiderDepartureTime.Value, DateTimeKind.Unspecified)
            : (DateTime?)null;
        var departureWasCorrupt = !existingDeparture.HasValue ||
                                  existingDeparture.Value > target ||
                                  existingDeparture.Value < target.AddDays(-1);
        var departure = !departureWasCorrupt
            ? existingDeparture!.Value
            : isPickupOrCourier
                ? target
                : target.AddHours(-1);
        departure = DateTime.SpecifyKind(departure, DateTimeKind.Unspecified);
        var departureChanged = order.RiderDepartureTime != departure;
        order.RiderDepartureTime = departure;
        if (departureChanged) scheduleRepairChanges++;

        var orderItemIds = order.OrderItems.Select(item => item.Id).ToList();
        var schedules = await context.OrderItemSchedules
            .Where(schedule => orderItemIds.Contains(schedule.OrderItemId))
            .ToListAsync();
        var repairedThisOrder = false;

        foreach (var schedule in schedules)
        {
            if (schedule.IsManualOverride || linkedScheduleIds.Contains(schedule.Id)) continue;
            var hasInconsistentTimeline = schedule.PackagingStartTime > target ||
                schedule.SalangStartTime > schedule.PackagingStartTime || schedule.TahiStartTime > schedule.SalangStartTime;
            var item = order.OrderItems.First(orderItem => orderItem.Id == schedule.OrderItemId);
            var categoryId = item.FulfilledItemCategoryId ?? item.ItemCategoryId;
            cookingProfiles.TryGetValue(categoryId, out var profile);
            var legacyPackagingMinutes = profile?.PackagingDurationMinutes ?? KitchenCapacityService.PackagingMinutes;
            var packagingStart = departure.AddMinutes(-KitchenCapacityService.PackagingMinutes);
            var salangMinutes = profile?.SalangDurationMinutes ?? 180;
            var tahiMinutes = profile?.TahiDurationMinutes ?? 60;
            var isNotDepartureAnchored = schedule.PackagingStartTime != packagingStart &&
                schedule.PackagingStartTime != departure.AddMinutes(-legacyPackagingMinutes);
            if (!departureWasCorrupt && !hasInconsistentTimeline && !isNotDepartureAnchored) continue;

            schedule.TargetDeliveryTime = target;
            schedule.PackagingStartTime = packagingStart;
            schedule.SalangStartTime = schedule.PackagingStartTime.AddMinutes(-salangMinutes);
            schedule.TahiStartTime = schedule.SalangStartTime.AddMinutes(-tahiMinutes);
            schedule.IsManualOverride = false;
            repairedThisOrder = true;
            scheduleRepairChanges++;
        }

        if (repairedThisOrder || departureChanged)
        {
            context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = "Schedule Timezone Repair",
                Changes = $"Corrected +8-hour schedule drift using Philippine local wall-clock time. Departure anchored to {departure:MMM dd, yyyy h:mm tt}.",
                ChangedBy = "System Startup Repair",
                Timestamp = DateTime.UtcNow
            });
        }
    }

    if (scheduleRepairChanges > 0)
    {
        await context.SaveChangesAsync();
    }

    // QA data can remove/recreate scenario orders. It must be explicitly opted in
    // so ordinary local API restarts never mutate or purge operational records.
    if (app.Environment.IsDevelopment() &&
        builder.Configuration.GetValue<bool>("SeedQaFixtures") &&
        builder.Configuration.GetValue<bool>("EnableQaDataSeeder"))
    {
        await QaDataSeeder.SeedQaDataAsync(scope.ServiceProvider);
    }

    // Realign schedules stranded on an old date after an order delivery-date edit.
    // Preserve genuine overnight departures and cooking intervals.
    static DateTime AlignDatePreservingClock(DateTime value, DateTime targetDate) =>
        DateTime.SpecifyKind(targetDate.Date.Add(value.TimeOfDay), DateTimeKind.Unspecified);

    var scheduleDateRepairOrders = await context.Orders
        .AsSplitQuery()
        .Include(order => order.OrderItems)
            .ThenInclude(item => item.OrderItemSchedules)
        .Where(order => !order.IsCancelled &&
                        !order.IsDraft &&
                        !order.IsTimeTbd &&
                        order.TargetDeliveryTime.HasValue)
        .ToListAsync();

    var scheduleDateRepairs = 0;
    foreach (var order in scheduleDateRepairOrders)
    {
        var target = DateTime.SpecifyKind(order.TargetDeliveryTime!.Value, DateTimeKind.Unspecified);
        var schedules = order.OrderItems.SelectMany(item => item.OrderItemSchedules).ToList();
        var scheduleDateMismatch = schedules.Any(schedule => schedule.TargetDeliveryTime.Date != target.Date);
        var departureDateMismatch = order.RiderDepartureTime.HasValue &&
                                    order.RiderDepartureTime.Value.Date != target.Date &&
                                    !OrderService.IsPriorDayDeparture(target, order.RiderDepartureTime.Value, order.Fulfillment);
        if (!scheduleDateMismatch && !departureDateMismatch)
        {
            continue;
        }

        if (departureDateMismatch || !order.RiderDepartureTime.HasValue)
        {
            order.RiderDepartureTime = order.RiderDepartureTime.HasValue
                ? AlignDatePreservingClock(order.RiderDepartureTime.Value, target)
                : target;
        }
        foreach (var schedule in schedules)
        {
            if (schedule.TargetDeliveryTime.Date == target.Date) continue;
            var shift = target.Date - schedule.TargetDeliveryTime.Date;
            schedule.TargetDeliveryTime += shift;
            schedule.TahiStartTime += shift;
            schedule.SalangStartTime += shift;
            schedule.PackagingStartTime += shift;
        }

        context.OrderAuditLogs.Add(new OrderAuditLog
        {
            OrderId = order.Id,
            ActionType = "Schedule Date Realigned",
            Changes = $"Aligned rider and kitchen schedule dates to {target:yyyy-MM-dd} while preserving each time of day.",
            ChangedBy = "System Startup Repair",
            Timestamp = DateTime.UtcNow,
            CreatedAt = DateTime.UtcNow
        });
        scheduleDateRepairs++;
    }

    if (scheduleDateRepairs > 0)
    {
        await context.SaveChangesAsync();
    }

    await OrderScheduleStartupRepair.BackfillWholeHeadsAsync(context, scope.ServiceProvider.GetRequiredService<ISchedulingService>());

    // Retroactively create missing StockOut ledger entries for completed orders.
    // The inventory service performs the bracket-level idempotency check, so this
    // pass is safe on every startup and cannot deduct an order twice.
    var reconciliationStart = new DateTime(2026, 10, 27);
    var todayPht = PhilippineTime.Today;
    var successfulPayments = await context.PaymentLogs
        .AsNoTracking()
        .Where(payment => payment.Status == PaymentStatus.Success && !payment.IsVoided)
        .GroupBy(payment => payment.OrderId)
        .Select(group => new { OrderId = group.Key, Total = group.Sum(payment => payment.Amount) })
        .ToDictionaryAsync(group => group.OrderId, group => group.Total);
    var reconciliationOrders = await context.Orders
        .AsNoTracking()
        .Where(order => !order.IsCancelled &&
                        order.TargetDeliveryTime.HasValue &&
                        order.TargetDeliveryTime.Value >= reconciliationStart &&
                        (order.RoutingStatus == DeliveryStatus.Delivered ||
                         order.SettlementCustodyStatus == "Settled" ||
                         order.TargetDeliveryTime.Value.Date < todayPht))
        .Select(order => new
        {
            order.Id,
            order.RoutingStatus,
            order.SettlementCustodyStatus,
            order.TargetDeliveryTime,
            order.Downpayment,
            order.GrandTotal
        })
        .ToListAsync();
    var inventoryService = scope.ServiceProvider.GetRequiredService<IInventoryService>();
    foreach (var order in reconciliationOrders)
    {
        successfulPayments.TryGetValue(order.Id, out var ledgerPaid);
        var isCompleted = order.RoutingStatus == DeliveryStatus.Delivered ||
                          string.Equals(order.SettlementCustodyStatus, "Settled", StringComparison.OrdinalIgnoreCase);
        var isPastAndPaidInFull = order.TargetDeliveryTime!.Value.Date < todayPht &&
                                  order.GrandTotal > 0 &&
                                  Math.Max(ledgerPaid, order.Downpayment) >= order.GrandTotal;
        if (isCompleted || isPastAndPaidInFull)
        {
            await inventoryService.DeductOrderStockIfCompletedAsync(order.Id, "System Startup Reconciliation");
        }
    }
}

// ==========================================
// PHASE 2: THE REQUEST PIPELINE (MIDDLEWARE)
// All 'app.Use...' statements stay down here!
// ==========================================

app.MapOpenApi();
app.UseSwagger();
app.UseSwaggerUI();

app.UseResponseCompression();

// 🟢 Use CORS right before mapping routes
app.UseCors("AllowReactApp"); 
app.UseAuthentication();
app.Use(async (httpContext, next) =>
{
    // Public QR logistics routes intentionally remain usable by unauthenticated
    // riders. An authenticated Accountant, however, is explicitly isolated from
    // every operational/revenue route even when an action is otherwise anonymous.
    if (httpContext.User.Identity?.IsAuthenticated == true &&
        httpContext.User.IsInRole(AppRoles.Accountant))
    {
        var path = httpContext.Request.Path;
        var isExpenseSummaryAlias = path.Equals("/api/reports/expenses-summary", StringComparison.OrdinalIgnoreCase);
        var isBlocked = path.StartsWithSegments("/api/orders") ||
                        path.StartsWithSegments("/api/schedules") ||
                        path.StartsWithSegments("/api/logistics") ||
                        path.StartsWithSegments("/api/dashboard") ||
                        path.StartsWithSegments("/api/analytics") ||
                        (path.StartsWithSegments("/api/reports") && !isExpenseSummaryAlias);
        if (isBlocked)
        {
            httpContext.Response.StatusCode = StatusCodes.Status403Forbidden;
            httpContext.Response.ContentType = "application/json";
            await httpContext.Response.WriteAsync("{\"message\":\"Accountant accounts are restricted to the expense ledger.\"}");
            return;
        }
    }

    await next();
});
app.UseAuthorization();
app.MapControllers();

var summaries = new[]
{
    "Freezing", "Bracing", "Chilly", "Cool", "Mild", "Warm", "Balmy", "Hot", "Sweltering", "Scorching"
};

app.MapGet("/weatherforecast", () =>
{
    var forecast = Enumerable.Range(1, 5).Select(index =>
        new WeatherForecast
        (
            DateOnly.FromDateTime(DateTime.Now.AddDays(index)),
            Random.Shared.Next(-20, 55),
            summaries[Random.Shared.Next(summaries.Length)]
        ))
        .ToArray();
    return forecast;
})
.WithName("GetWeatherForecast");

app.Run();

record WeatherForecast(DateOnly Date, int TemperatureC, string? Summary)
{
    public int TemperatureF => 32 + (int)(TemperatureC / 0.5556);
}
