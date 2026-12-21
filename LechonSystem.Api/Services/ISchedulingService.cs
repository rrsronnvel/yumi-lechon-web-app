using System;
using System.Threading.Tasks;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;

namespace LechonSystem.Api.Services;

public interface ISchedulingService
{
    Task<OrderItemSchedule> CalculateScheduleAsync(int orderItemId, DateTime targetDeliveryTime, int itemCategoryId, DateTime? riderDepartureTime = null);
    Task SynchronizeItemSchedulesAsync(OrderItem item, Order order, ItemCategory category);
    Task<object> GetDailyRosterAsync(DateTime targetDate);
    Task<DailySheetsResponseDto> GetDailySheetsAsync(DateTime? date = null, bool includeDrafts = true);
    Task SetCookingStationAsync(int scheduleId, CookingStationRequest request);
    Task<int> SyncOvenWaveSalangAsync(SyncOvenWaveSalangRequest request);
    Task<OrderItemSchedule> OverrideScheduleItemAsync(int orderItemId, OverrideScheduleRequest request);
    Task<OrderItemSchedule> OverrideScheduleAsync(int orderItemId, OverrideScheduleRequest request);
    Task<ResetScheduleAutoResponse> ResetSchedulesToAutoAsync(ResetScheduleAutoRequest request);
    Task<FreebiesPrepResponseDto> GetFreebiesPrepSheetAsync(DateTime targetDate);
    Task<FreebiesPrepResponseDto> GetFreebiesPrepAsync(DateTime? date = null);
    Task<KitchenPrepRequestDto> CreateKitchenPrepRequestAsync(CreateKitchenPrepRequestDto dto, string createdBy);
    Task<bool> DeleteKitchenPrepRequestAsync(int id);
    Task<bool> RealignOrderScheduleDatesAsync(int orderId);
    Task<PiggybackPoleLinkDto> CreatePiggybackPoleLinkAsync(CreatePiggybackPoleLinkRequest request);
    Task<bool> DeletePiggybackPoleLinkAsync(int linkId);
    Task<bool> SetStandaloneBellyAsync(SetPiggybackStandaloneRequest request);
    Task<BellyPoleGroupDto> UpsertBellyPoleGroupAsync(UpsertBellyPoleGroupRequest request, bool isOwner);
    Task<bool> DeleteBellyPoleGroupAsync(int groupId, bool optOutAutoGroup = true);
    Task<bool> RemoveBellyFromPoleGroupAsync(int groupId, int bellyOrderId, int bellyUnitIndex, bool optOutAutoGroup = true);
    Task<bool> SetBellyAutoGroupOptOutAsync(SetBellyAutoGroupOptOutRequest request);
    Task PrepareOrderSchedulesForRescheduleAsync(Order order);
    Task ReconcileOrderPiggybackLinksAsync(int orderId, bool forceUnlink = false);
}
