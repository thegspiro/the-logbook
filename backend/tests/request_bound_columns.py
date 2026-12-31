"""Request fields bounded to the column they are stored in, and the ones that are not.

Read by ``test_request_numeric_bounds.py``. A request field of a numeric type with no
upper bound passes validation for a value its column cannot hold, then fails at flush
as MySQL error 1264 (reported as "An unexpected error occurred"). Every such field is
either in ``COLUMN_BACKED`` -- bounded to the column named beside it, and checked against
that column's real range -- or in ``NOT_COLUMN_BACKED`` with the reason it has no column
to mirror.

Adding a request field: bound it (``app/schemas/column_bounds.py`` has the constants) and
add a ``COLUMN_BACKED`` row. A field matched to its column by name alone, where every
column of that name has the same type, is still a row; the model is one of them.

Row format: ``schema module:Class.field=Model.column``.

``POLICY_BOUNDED`` is the third list: a field a department's rules bound *below* the
column, so a typo cannot flow into every total. Its bound is checked to sit inside the
column's range (and to refuse a value past it), where ``COLUMN_BACKED`` asserts the two
are equal. Request schemas only: the ``*Base`` a response inherits keeps the column's own
range, so a row written before a policy bound still serializes.
"""

from decimal import Decimal

COLUMN_BACKED = [
    # app.api.v1.endpoints.compliance_officer
    "app.api.v1.endpoints.compliance_officer:AnnualReportExportRequest.year=Apparatus.year",
    # app.api.v1.endpoints.elections
    "app.api.v1.endpoints.elections:VoteWithToken.vote_rank=Vote.vote_rank",
    # app.api.v1.endpoints.labels
    "app.api.v1.endpoints.labels:LabelPrinterBody.dpi=LabelPrinter.dpi",
    "app.api.v1.endpoints.labels:LabelPrinterUpdateBody.dpi=LabelPrinter.dpi",
    # app.schemas.admin_hours
    "app.schemas.admin_hours:AdminHoursCategoryCreate.auto_approve_under_hours=AdminHoursCategory.auto_approve_under_hours",
    "app.schemas.admin_hours:AdminHoursCategoryCreate.max_hours_per_session=AdminHoursCategory.max_hours_per_session",
    "app.schemas.admin_hours:AdminHoursCategoryCreate.sort_order=AdminHoursCategory.sort_order",
    "app.schemas.admin_hours:AdminHoursCategoryUpdate.auto_approve_under_hours=AdminHoursCategory.auto_approve_under_hours",
    "app.schemas.admin_hours:AdminHoursCategoryUpdate.max_hours_per_session=AdminHoursCategory.max_hours_per_session",
    "app.schemas.admin_hours:AdminHoursCategoryUpdate.sort_order=AdminHoursCategory.sort_order",
    # app.schemas.apparatus
    "app.schemas.apparatus:ApparatusArchive.sold_price=Apparatus.sold_price",
    "app.schemas.apparatus:ApparatusBase.current_hours=Apparatus.current_hours",
    "app.schemas.apparatus:ApparatusBase.current_mileage=Apparatus.current_mileage",
    "app.schemas.apparatus:ApparatusBase.current_value=Apparatus.current_value",
    "app.schemas.apparatus:ApparatusBase.depreciation_years=Apparatus.depreciation_years",
    "app.schemas.apparatus:ApparatusBase.foam_capacity_gallons=Apparatus.foam_capacity_gallons",
    "app.schemas.apparatus:ApparatusBase.fuel_capacity_gallons=Apparatus.fuel_capacity_gallons",
    "app.schemas.apparatus:ApparatusBase.gvwr=Apparatus.gvwr",
    "app.schemas.apparatus:ApparatusBase.ladder_length_feet=Apparatus.ladder_length_feet",
    "app.schemas.apparatus:ApparatusBase.monthly_payment=Apparatus.monthly_payment",
    "app.schemas.apparatus:ApparatusBase.original_value=Apparatus.original_value",
    "app.schemas.apparatus:ApparatusBase.pump_capacity_gpm=Apparatus.pump_capacity_gpm",
    "app.schemas.apparatus:ApparatusBase.purchase_price=Apparatus.purchase_price",
    "app.schemas.apparatus:ApparatusBase.salvage_value=Apparatus.salvage_value",
    "app.schemas.apparatus:ApparatusBase.seating_capacity=Apparatus.seating_capacity",
    "app.schemas.apparatus:ApparatusBase.tank_capacity_gallons=Apparatus.tank_capacity_gallons",
    "app.schemas.apparatus:ApparatusComponentBase.expected_life_years=ApparatusComponent.expected_life_years",
    "app.schemas.apparatus:ApparatusComponentBase.sort_order=ApparatusComponent.sort_order",
    "app.schemas.apparatus:ApparatusComponentNoteBase.actual_cost=ApparatusComponentNote.actual_cost",
    "app.schemas.apparatus:ApparatusComponentNoteBase.estimated_cost=ApparatusComponentNote.estimated_cost",
    "app.schemas.apparatus:ApparatusComponentNoteUpdate.actual_cost=ApparatusComponentNote.actual_cost",
    "app.schemas.apparatus:ApparatusComponentNoteUpdate.estimated_cost=ApparatusComponentNote.estimated_cost",
    "app.schemas.apparatus:ApparatusComponentUpdate.expected_life_years=ApparatusComponent.expected_life_years",
    "app.schemas.apparatus:ApparatusComponentUpdate.sort_order=ApparatusComponent.sort_order",
    "app.schemas.apparatus:ApparatusDocumentCreate.file_size=ApparatusDocument.file_size",
    "app.schemas.apparatus:ApparatusEquipmentBase.quantity=ApparatusEquipment.quantity",
    "app.schemas.apparatus:ApparatusEquipmentUpdate.quantity=ApparatusEquipment.quantity",
    "app.schemas.apparatus:ApparatusFuelLogBase.gallons=ApparatusFuelLog.gallons",
    "app.schemas.apparatus:ApparatusFuelLogBase.hours_at_fill=ApparatusFuelLog.hours_at_fill",
    "app.schemas.apparatus:ApparatusFuelLogBase.mileage_at_fill=ApparatusFuelLog.mileage_at_fill",
    "app.schemas.apparatus:ApparatusFuelLogBase.price_per_gallon=ApparatusFuelLog.price_per_gallon",
    "app.schemas.apparatus:ApparatusFuelLogBase.total_cost=ApparatusFuelLog.total_cost",
    "app.schemas.apparatus:ApparatusMaintenanceBase.cost=ApparatusMaintenance.cost",
    "app.schemas.apparatus:ApparatusMaintenanceBase.hours_at_service=ApparatusMaintenance.hours_at_service",
    "app.schemas.apparatus:ApparatusMaintenanceBase.mileage_at_service=ApparatusMaintenance.mileage_at_service",
    "app.schemas.apparatus:ApparatusMaintenanceBase.next_due_hours=ApparatusMaintenance.next_due_hours",
    "app.schemas.apparatus:ApparatusMaintenanceBase.next_due_mileage=ApparatusMaintenance.next_due_mileage",
    "app.schemas.apparatus:ApparatusMaintenanceTypeBase.default_interval_hours=ApparatusMaintenanceType.default_interval_hours",
    "app.schemas.apparatus:ApparatusMaintenanceTypeBase.default_interval_miles=ApparatusMaintenanceType.default_interval_miles",
    "app.schemas.apparatus:ApparatusMaintenanceTypeBase.default_interval_value=ApparatusMaintenanceType.default_interval_value",
    "app.schemas.apparatus:ApparatusMaintenanceTypeBase.sort_order=ApparatusMaintenanceType.sort_order",
    "app.schemas.apparatus:ApparatusMaintenanceTypeUpdate.default_interval_hours=ApparatusMaintenanceType.default_interval_hours",
    "app.schemas.apparatus:ApparatusMaintenanceTypeUpdate.default_interval_miles=ApparatusMaintenanceType.default_interval_miles",
    "app.schemas.apparatus:ApparatusMaintenanceTypeUpdate.default_interval_value=ApparatusMaintenanceType.default_interval_value",
    "app.schemas.apparatus:ApparatusMaintenanceTypeUpdate.sort_order=ApparatusMaintenanceType.sort_order",
    "app.schemas.apparatus:ApparatusMaintenanceUpdate.cost=ApparatusMaintenance.cost",
    "app.schemas.apparatus:ApparatusMaintenanceUpdate.hours_at_service=ApparatusMaintenance.hours_at_service",
    "app.schemas.apparatus:ApparatusMaintenanceUpdate.mileage_at_service=ApparatusMaintenance.mileage_at_service",
    "app.schemas.apparatus:ApparatusMaintenanceUpdate.next_due_hours=ApparatusMaintenance.next_due_hours",
    "app.schemas.apparatus:ApparatusMaintenanceUpdate.next_due_mileage=ApparatusMaintenance.next_due_mileage",
    "app.schemas.apparatus:ApparatusPhotoCreate.file_size=ApparatusPhoto.file_size",
    "app.schemas.apparatus:ApparatusStatusBase.sort_order=ApparatusStatus.sort_order",
    "app.schemas.apparatus:ApparatusStatusChange.current_hours=Apparatus.current_hours",
    "app.schemas.apparatus:ApparatusStatusChange.current_mileage=Apparatus.current_mileage",
    "app.schemas.apparatus:ApparatusStatusUpdate.sort_order=ApparatusStatus.sort_order",
    "app.schemas.apparatus:ApparatusTypeBase.sort_order=ApparatusType.sort_order",
    "app.schemas.apparatus:ApparatusTypeUpdate.sort_order=ApparatusType.sort_order",
    "app.schemas.apparatus:ApparatusUpdate.current_hours=Apparatus.current_hours",
    "app.schemas.apparatus:ApparatusUpdate.current_mileage=Apparatus.current_mileage",
    "app.schemas.apparatus:ApparatusUpdate.current_value=Apparatus.current_value",
    "app.schemas.apparatus:ApparatusUpdate.depreciation_years=Apparatus.depreciation_years",
    "app.schemas.apparatus:ApparatusUpdate.foam_capacity_gallons=Apparatus.foam_capacity_gallons",
    "app.schemas.apparatus:ApparatusUpdate.fuel_capacity_gallons=Apparatus.fuel_capacity_gallons",
    "app.schemas.apparatus:ApparatusUpdate.gvwr=Apparatus.gvwr",
    "app.schemas.apparatus:ApparatusUpdate.ladder_length_feet=Apparatus.ladder_length_feet",
    "app.schemas.apparatus:ApparatusUpdate.monthly_payment=Apparatus.monthly_payment",
    "app.schemas.apparatus:ApparatusUpdate.original_value=Apparatus.original_value",
    "app.schemas.apparatus:ApparatusUpdate.pump_capacity_gpm=Apparatus.pump_capacity_gpm",
    "app.schemas.apparatus:ApparatusUpdate.purchase_price=Apparatus.purchase_price",
    "app.schemas.apparatus:ApparatusUpdate.salvage_value=Apparatus.salvage_value",
    "app.schemas.apparatus:ApparatusUpdate.seating_capacity=Apparatus.seating_capacity",
    "app.schemas.apparatus:ApparatusUpdate.tank_capacity_gallons=Apparatus.tank_capacity_gallons",
    "app.schemas.apparatus:EvocLevelBase.sort_order=EvocLevel.sort_order",
    "app.schemas.apparatus:EvocLevelUpdate.sort_order=EvocLevel.sort_order",
    # app.schemas.compliance_config
    "app.schemas.compliance_config:AdminHoursRequirementItem.required_hours=RecertificationPathway.required_hours",
    "app.schemas.compliance_config:ComplianceProfileBase.priority=ComplianceProfile.priority",
    "app.schemas.compliance_config:ComplianceProfileUpdate.priority=ComplianceProfile.priority",
    # app.schemas.course_cohort
    "app.schemas.course_cohort:CohortAdHocClassCreate.credit_hours=CourseClass.credit_hours",
    "app.schemas.course_cohort:CourseClassBase.credit_hours=CourseClass.credit_hours",
    "app.schemas.course_cohort:CourseClassBase.day_offset=CourseClass.day_offset",
    "app.schemas.course_cohort:CourseClassCreate.sequence=CourseClass.sequence",
    "app.schemas.course_cohort:CourseClassUpdate.credit_hours=CourseClass.credit_hours",
    "app.schemas.course_cohort:CourseClassUpdate.day_offset=CourseClass.day_offset",
    # app.schemas.election
    "app.schemas.election:BulkVoteItem.vote_rank=Vote.vote_rank",
    "app.schemas.election:CandidateBase.display_order=Candidate.display_order",
    "app.schemas.election:CandidateUpdate.display_order=Candidate.display_order",
    "app.schemas.election:ElectionBase.max_votes_per_position=Election.max_votes_per_position",
    "app.schemas.election:ElectionBase.quorum_value=Election.quorum_value",
    "app.schemas.election:ElectionBase.victory_threshold=Election.victory_threshold",
    "app.schemas.election:ElectionUpdate.max_votes_per_position=Election.max_votes_per_position",
    "app.schemas.election:ElectionUpdate.quorum_value=Election.quorum_value",
    "app.schemas.election:ElectionUpdate.victory_threshold=Election.victory_threshold",
    "app.schemas.election:ProxyVoteCreate.vote_rank=Vote.vote_rank",
    "app.schemas.election:VoteCreate.vote_rank=Vote.vote_rank",
    # app.schemas.equipment_check
    "app.schemas.equipment_check:CheckItemResultSubmit.critical_minimum_quantity=ShiftEquipmentCheckItem.critical_minimum_quantity",
    "app.schemas.equipment_check:CheckItemResultSubmit.level_reading=ShiftEquipmentCheckItem.level_reading",
    "app.schemas.equipment_check:CheckItemResultSubmit.quantity_found=ShiftEquipmentCheckItem.quantity_found",
    "app.schemas.equipment_check:CheckItemResultSubmit.required_quantity=ShiftEquipmentCheckItem.required_quantity",
    "app.schemas.equipment_check:CheckSealSubmit.cleared_item_count=ShiftEquipmentCheckSeal.cleared_item_count",
    "app.schemas.equipment_check:CheckTemplateCompartmentClone.sort_order=CheckTemplateCompartment.sort_order",
    "app.schemas.equipment_check:CheckTemplateCompartmentCreate.sort_order=CheckTemplateCompartment.sort_order",
    "app.schemas.equipment_check:CheckTemplateCompartmentUpdate.sort_order=CheckTemplateCompartment.sort_order",
    "app.schemas.equipment_check:CheckTemplateItemCreate.critical_minimum_quantity=CheckTemplateItem.critical_minimum_quantity",
    "app.schemas.equipment_check:CheckTemplateItemCreate.expected_quantity=CheckTemplateItem.expected_quantity",
    "app.schemas.equipment_check:CheckTemplateItemCreate.expiration_warning_days=CheckTemplateItem.expiration_warning_days",
    "app.schemas.equipment_check:CheckTemplateItemCreate.min_level=CheckTemplateItem.min_level",
    "app.schemas.equipment_check:CheckTemplateItemCreate.required_quantity=CheckTemplateItem.required_quantity",
    "app.schemas.equipment_check:CheckTemplateItemCreate.sort_order=CheckTemplateItem.sort_order",
    "app.schemas.equipment_check:CheckTemplateItemUpdate.critical_minimum_quantity=CheckTemplateItem.critical_minimum_quantity",
    "app.schemas.equipment_check:CheckTemplateItemUpdate.expected_quantity=CheckTemplateItem.expected_quantity",
    "app.schemas.equipment_check:CheckTemplateItemUpdate.expiration_warning_days=CheckTemplateItem.expiration_warning_days",
    "app.schemas.equipment_check:CheckTemplateItemUpdate.min_level=CheckTemplateItem.min_level",
    "app.schemas.equipment_check:CheckTemplateItemUpdate.required_quantity=CheckTemplateItem.required_quantity",
    "app.schemas.equipment_check:CheckTemplateItemUpdate.sort_order=CheckTemplateItem.sort_order",
    "app.schemas.equipment_check:DeployedLotUpdateRequest.quantity=CheckItemDeployedLot.quantity",
    "app.schemas.equipment_check:EquipmentCheckTemplateCreate.sort_order=EquipmentCheckTemplate.sort_order",
    "app.schemas.equipment_check:EquipmentCheckTemplateUpdate.sort_order=EquipmentCheckTemplate.sort_order",
    "app.schemas.equipment_check:ItemQuantityRequest.quantity=CheckTemplateItem.quantity_on_truck",
    "app.schemas.equipment_check:ItemUsedRequest.quantity_used=CheckTemplateItem.quantity_on_truck",
    "app.schemas.equipment_check:LotSwapRequest.quantity=CheckItemDeployedLot.quantity",
    # app.schemas.event
    "app.schemas.event:EventBase.max_attendees=Event.max_attendees",
    "app.schemas.event:EventTemplateCreate.max_attendees=EventTemplate.max_attendees",
    "app.schemas.event:EventTemplateUpdate.max_attendees=EventTemplate.max_attendees",
    "app.schemas.event:EventUpdate.max_attendees=Event.max_attendees",
    "app.schemas.event:RSVPOverride.override_duration_minutes=EventRSVP.override_duration_minutes",
    "app.schemas.event:RecurringEventCreate.max_attendees=Event.max_attendees",
    # app.schemas.facilities
    "app.schemas.facilities:FacilityBase.latitude=Facility.latitude",
    "app.schemas.facilities:FacilityBase.longitude=Facility.longitude",
    "app.schemas.facilities:FacilityBase.lot_size_acres=Facility.lot_size_acres",
    "app.schemas.facilities:FacilityBase.max_occupancy=Facility.max_occupancy",
    "app.schemas.facilities:FacilityBase.num_bays=Facility.num_bays",
    "app.schemas.facilities:FacilityBase.num_floors=Facility.num_floors",
    "app.schemas.facilities:FacilityBase.sleeping_quarters=Facility.sleeping_quarters",
    "app.schemas.facilities:FacilityBase.square_footage=Facility.square_footage",
    "app.schemas.facilities:FacilityCapitalProjectBase.actual_cost=FacilityCapitalProject.actual_cost",
    "app.schemas.facilities:FacilityCapitalProjectBase.estimated_cost=FacilityCapitalProject.estimated_cost",
    "app.schemas.facilities:FacilityCapitalProjectUpdate.actual_cost=FacilityCapitalProject.actual_cost",
    "app.schemas.facilities:FacilityCapitalProjectUpdate.estimated_cost=FacilityCapitalProject.estimated_cost",
    "app.schemas.facilities:FacilityComplianceItemCreate.sort_order=AdminHoursCategory.sort_order",
    "app.schemas.facilities:FacilityComplianceItemUpdate.sort_order=AdminHoursCategory.sort_order",
    "app.schemas.facilities:FacilityEmergencyContactBase.priority=FacilityEmergencyContact.priority",
    "app.schemas.facilities:FacilityEmergencyContactUpdate.priority=FacilityEmergencyContact.priority",
    "app.schemas.facilities:FacilityInsurancePolicyBase.annual_premium=FacilityInsurancePolicy.annual_premium",
    "app.schemas.facilities:FacilityInsurancePolicyBase.coverage_amount=FacilityInsurancePolicy.coverage_amount",
    "app.schemas.facilities:FacilityInsurancePolicyBase.deductible=FacilityInsurancePolicy.deductible",
    "app.schemas.facilities:FacilityInsurancePolicyUpdate.annual_premium=FacilityInsurancePolicy.annual_premium",
    "app.schemas.facilities:FacilityInsurancePolicyUpdate.coverage_amount=FacilityInsurancePolicy.coverage_amount",
    "app.schemas.facilities:FacilityInsurancePolicyUpdate.deductible=FacilityInsurancePolicy.deductible",
    "app.schemas.facilities:FacilityMaintenanceBase.cost=FacilityMaintenance.cost",
    "app.schemas.facilities:FacilityMaintenanceTypeBase.default_interval_value=FacilityMaintenanceType.default_interval_value",
    "app.schemas.facilities:FacilityMaintenanceTypeUpdate.default_interval_value=FacilityMaintenanceType.default_interval_value",
    "app.schemas.facilities:FacilityMaintenanceUpdate.cost=FacilityMaintenance.cost",
    "app.schemas.facilities:FacilityRoomBase.capacity=FacilityRoom.capacity",
    "app.schemas.facilities:FacilityRoomBase.floor=FacilityRoom.floor",
    "app.schemas.facilities:FacilityRoomBase.sort_order=FacilityRoom.sort_order",
    "app.schemas.facilities:FacilityRoomBase.square_footage=FacilityRoom.square_footage",
    "app.schemas.facilities:FacilityRoomUpdate.capacity=FacilityRoom.capacity",
    "app.schemas.facilities:FacilityRoomUpdate.floor=FacilityRoom.floor",
    "app.schemas.facilities:FacilityRoomUpdate.sort_order=FacilityRoom.sort_order",
    "app.schemas.facilities:FacilityRoomUpdate.square_footage=FacilityRoom.square_footage",
    "app.schemas.facilities:FacilityShutoffLocationCreate.floor=FacilityShutoffLocation.floor",
    "app.schemas.facilities:FacilityShutoffLocationUpdate.floor=FacilityShutoffLocation.floor",
    "app.schemas.facilities:FacilitySystemBase.expected_life_years=FacilitySystem.expected_life_years",
    "app.schemas.facilities:FacilitySystemBase.sort_order=FacilitySystem.sort_order",
    "app.schemas.facilities:FacilitySystemBase.test_frequency_days=FacilitySystem.test_frequency_days",
    "app.schemas.facilities:FacilitySystemUpdate.expected_life_years=FacilitySystem.expected_life_years",
    "app.schemas.facilities:FacilitySystemUpdate.sort_order=FacilitySystem.sort_order",
    "app.schemas.facilities:FacilitySystemUpdate.test_frequency_days=FacilitySystem.test_frequency_days",
    "app.schemas.facilities:FacilityUpdate.latitude=Facility.latitude",
    "app.schemas.facilities:FacilityUpdate.longitude=Facility.longitude",
    "app.schemas.facilities:FacilityUpdate.lot_size_acres=Facility.lot_size_acres",
    "app.schemas.facilities:FacilityUpdate.max_occupancy=Facility.max_occupancy",
    "app.schemas.facilities:FacilityUpdate.num_bays=Facility.num_bays",
    "app.schemas.facilities:FacilityUpdate.num_floors=Facility.num_floors",
    "app.schemas.facilities:FacilityUpdate.sleeping_quarters=Facility.sleeping_quarters",
    "app.schemas.facilities:FacilityUpdate.square_footage=Facility.square_footage",
    "app.schemas.facilities:FacilityUtilityReadingCreate.amount=FacilityUtilityReading.amount",
    "app.schemas.facilities:FacilityUtilityReadingCreate.usage_quantity=FacilityUtilityReading.usage_quantity",
    "app.schemas.facilities:FacilityUtilityReadingUpdate.amount=FacilityUtilityReading.amount",
    "app.schemas.facilities:FacilityUtilityReadingUpdate.usage_quantity=FacilityUtilityReading.usage_quantity",
    # app.schemas.finance
    "app.schemas.finance:ApprovalChainStepCreate.step_order=ApprovalChainStep.step_order",
    "app.schemas.finance:ApprovalChainStepUpdate.step_order=ApprovalChainStep.step_order",
    "app.schemas.finance:BudgetCategoryCreate.sort_order=BudgetCategory.sort_order",
    "app.schemas.finance:BudgetCategoryUpdate.sort_order=BudgetCategory.sort_order",
    "app.schemas.finance:DuesScheduleCreate.grace_period_days=DuesSchedule.grace_period_days",
    "app.schemas.finance:DuesScheduleUpdate.grace_period_days=DuesSchedule.grace_period_days",
    # app.schemas.forms
    "app.schemas.forms:FormFieldBase.max_length=FormField.max_length",
    "app.schemas.forms:FormFieldBase.max_value=FormField.max_value",
    "app.schemas.forms:FormFieldBase.min_length=FormField.min_length",
    "app.schemas.forms:FormFieldBase.min_value=FormField.min_value",
    "app.schemas.forms:FormFieldBase.sort_order=FormField.sort_order",
    "app.schemas.forms:FormFieldUpdate.max_length=FormField.max_length",
    "app.schemas.forms:FormFieldUpdate.max_value=FormField.max_value",
    "app.schemas.forms:FormFieldUpdate.min_length=FormField.min_length",
    "app.schemas.forms:FormFieldUpdate.min_value=FormField.min_value",
    "app.schemas.forms:FormFieldUpdate.sort_order=FormField.sort_order",
    # app.schemas.grant
    "app.schemas.grant:CampaignBase.goal_amount=FundraisingCampaign.goal_amount",
    "app.schemas.grant:CampaignBase.minimum_donation=FundraisingCampaign.minimum_donation",
    "app.schemas.grant:DonationBase.amount=Donation.amount",
    "app.schemas.grant:FundraisingEventBase.max_attendees=Event.max_attendees",
    "app.schemas.grant:FundraisingEventBase.revenue_goal=FundraisingEvent.revenue_goal",
    "app.schemas.grant:FundraisingEventBase.ticket_price=FundraisingEvent.ticket_price",
    "app.schemas.grant:FundraisingEventUpdate.current_attendees=FundraisingEvent.current_attendees",
    "app.schemas.grant:FundraisingEventUpdate.max_attendees=Event.max_attendees",
    "app.schemas.grant:GrantApplicationBase.amount_awarded=GrantApplication.amount_awarded",
    "app.schemas.grant:GrantApplicationBase.amount_requested=GrantApplication.amount_requested",
    "app.schemas.grant:GrantApplicationBase.match_amount=GrantApplication.match_amount",
    "app.schemas.grant:GrantApplicationBase.performance_period_months=GrantApplication.performance_period_months",
    "app.schemas.grant:GrantApplicationUpdate.performance_period_months=GrantApplication.performance_period_months",
    "app.schemas.grant:GrantBudgetItemBase.amount_budgeted=Budget.amount_budgeted",
    "app.schemas.grant:GrantBudgetItemBase.federal_share=GrantBudgetItem.federal_share",
    "app.schemas.grant:GrantBudgetItemBase.local_match=GrantBudgetItem.local_match",
    "app.schemas.grant:GrantBudgetItemBase.sort_order=AdminHoursCategory.sort_order",
    "app.schemas.grant:GrantBudgetItemUpdate.sort_order=AdminHoursCategory.sort_order",
    "app.schemas.grant:GrantComplianceTaskBase.reminder_days_before=GrantComplianceTask.reminder_days_before",
    "app.schemas.grant:GrantComplianceTaskUpdate.reminder_days_before=GrantComplianceTask.reminder_days_before",
    "app.schemas.grant:GrantExpenditureBase.amount=GrantExpenditure.amount",
    "app.schemas.grant:GrantOpportunityBase.typical_award_max=GrantOpportunity.typical_award_max",
    "app.schemas.grant:GrantOpportunityBase.typical_award_min=GrantOpportunity.typical_award_min",
    "app.schemas.grant:PledgeBase.pledged_amount=Pledge.pledged_amount",
    # app.schemas.inventory
    "app.schemas.inventory:BatchReturnItem.quantity=ItemIssuance.quantity_issued",
    "app.schemas.inventory:BatchScanItem.quantity=ItemIssuance.quantity_issued",
    "app.schemas.inventory:BulkIssuanceTarget.quantity=ItemIssuance.quantity_issued",
    "app.schemas.inventory:EquipmentKitCreate.min_rank_order=EquipmentKit.min_rank_order",
    "app.schemas.inventory:EquipmentKitItemCreate.quantity=EquipmentKitItem.quantity",
    "app.schemas.inventory:EquipmentKitUpdate.min_rank_order=EquipmentKit.min_rank_order",
    "app.schemas.inventory:EquipmentRequestCreate.quantity=EquipmentRequest.quantity",
    "app.schemas.inventory:EquipmentRequestFulfill.quantity=EquipmentRequest.quantity",
    "app.schemas.inventory:InventoryCategoryBase.low_stock_threshold=InventoryCategory.low_stock_threshold",
    "app.schemas.inventory:InventoryCategoryUpdate.low_stock_threshold=InventoryCategory.low_stock_threshold",
    "app.schemas.inventory:InventoryItemBase.current_value=InventoryItem.current_value",
    "app.schemas.inventory:InventoryItemBase.expected_lifetime_years=InventoryItem.expected_lifetime_years",
    "app.schemas.inventory:InventoryItemBase.inspection_interval_days=InventoryItem.inspection_interval_days",
    "app.schemas.inventory:InventoryItemBase.min_rank_order=InventoryItem.min_rank_order",
    "app.schemas.inventory:InventoryItemBase.purchase_price=InventoryItem.purchase_price",
    "app.schemas.inventory:InventoryItemBase.quantity=InventoryItem.quantity",
    "app.schemas.inventory:InventoryItemBase.reorder_point=InventoryItem.reorder_point",
    "app.schemas.inventory:InventoryItemBase.replacement_cost=InventoryItem.replacement_cost",
    "app.schemas.inventory:InventoryItemBase.weight=InventoryItem.weight",
    "app.schemas.inventory:InventoryItemBulkEntry.quantity=InventoryItem.quantity",
    "app.schemas.inventory:InventoryItemBulkEntry.reorder_point=InventoryItem.reorder_point",
    "app.schemas.inventory:InventoryItemUpdate.current_value=InventoryItem.current_value",
    "app.schemas.inventory:InventoryItemUpdate.expected_lifetime_years=InventoryItem.expected_lifetime_years",
    "app.schemas.inventory:InventoryItemUpdate.inspection_interval_days=InventoryItem.inspection_interval_days",
    "app.schemas.inventory:InventoryItemUpdate.min_rank_order=InventoryItem.min_rank_order",
    "app.schemas.inventory:InventoryItemUpdate.purchase_price=InventoryItem.purchase_price",
    "app.schemas.inventory:InventoryItemUpdate.quantity=InventoryItem.quantity",
    "app.schemas.inventory:InventoryItemUpdate.reorder_point=InventoryItem.reorder_point",
    "app.schemas.inventory:InventoryItemUpdate.replacement_cost=InventoryItem.replacement_cost",
    "app.schemas.inventory:InventoryItemUpdate.weight=InventoryItem.weight",
    "app.schemas.inventory:InventoryLotBase.quantity=InventoryLot.quantity",
    "app.schemas.inventory:InventoryLotBulkEntry.quantity=InventoryLot.quantity",
    "app.schemas.inventory:InventoryLotUpdate.quantity=InventoryLot.quantity",
    "app.schemas.inventory:IssuanceAllowanceCreate.max_quantity=IssuanceAllowance.max_quantity",
    "app.schemas.inventory:IssuanceAllowanceUpdate.max_quantity=IssuanceAllowance.max_quantity",
    "app.schemas.inventory:IssuanceChargeRequest.charge_amount=ItemIssuance.charge_amount",
    "app.schemas.inventory:ItemIssuanceCreate.quantity=ItemIssuance.quantity_issued",
    "app.schemas.inventory:ItemIssuanceReturnRequest.quantity_returned=ItemIssuance.quantity_issued",
    "app.schemas.inventory:ItemVariantGroupCreate.base_price=ItemVariantGroup.base_price",
    "app.schemas.inventory:ItemVariantGroupCreate.base_replacement_cost=ItemVariantGroup.base_replacement_cost",
    "app.schemas.inventory:ItemVariantGroupUpdate.base_price=ItemVariantGroup.base_price",
    "app.schemas.inventory:ItemVariantGroupUpdate.base_replacement_cost=ItemVariantGroup.base_replacement_cost",
    "app.schemas.inventory:MaintenanceRecordBase.cost=MaintenanceRecord.cost",
    "app.schemas.inventory:MaintenanceRecordBase.labor_hours=MaintenanceRecord.labor_hours",
    "app.schemas.inventory:MaintenanceRecordBase.parts_cost=MaintenanceRecord.parts_cost",
    "app.schemas.inventory:MaintenanceRecordUpdate.cost=MaintenanceRecord.cost",
    "app.schemas.inventory:MaintenanceRecordUpdate.labor_hours=MaintenanceRecord.labor_hours",
    "app.schemas.inventory:MaintenanceRecordUpdate.parts_cost=MaintenanceRecord.parts_cost",
    "app.schemas.inventory:NFPAInspectionDetailCreate.cylinder_pressure=NFPAInspectionDetail.cylinder_pressure",
    "app.schemas.inventory:ReorderCorrectionRequest.expected_version=ReorderRequest.version",
    "app.schemas.inventory:ReorderReceiptCreate.expected_version=ReorderRequest.version",
    "app.schemas.inventory:ReorderReceiptCreate.quantity=ReorderReceipt.quantity",
    "app.schemas.inventory:ReorderReceiptCreate.unit_cost=ReorderReceipt.unit_cost",
    "app.schemas.inventory:ReorderRequestCreate.estimated_unit_cost=ReorderRequest.estimated_unit_cost",
    "app.schemas.inventory:ReorderRequestCreate.quantity_requested=ReorderRequest.quantity_requested",
    "app.schemas.inventory:ReorderRequestUpdate.actual_unit_cost=ReorderRequest.actual_unit_cost",
    "app.schemas.inventory:ReorderRequestUpdate.estimated_unit_cost=ReorderRequest.estimated_unit_cost",
    "app.schemas.inventory:ReorderRequestUpdate.quantity_received=ReorderRequest.quantity_received",
    "app.schemas.inventory:ReorderRequestUpdate.quantity_requested=ReorderRequest.quantity_requested",
    "app.schemas.inventory:ReorderTransitionRequest.expected_version=ReorderRequest.version",
    "app.schemas.inventory:ReturnRequestCreate.quantity_returning=ReturnRequest.quantity_returning",
    "app.schemas.inventory:ReturnRequestReview.received_quantity=ReturnRequest.received_quantity",
    "app.schemas.inventory:SizeVariantCreate.purchase_price=InventoryItem.purchase_price",
    "app.schemas.inventory:SizeVariantCreate.quantity_per_variant=InventoryItem.quantity",
    "app.schemas.inventory:SizeVariantCreate.replacement_cost=InventoryItem.replacement_cost",
    "app.schemas.inventory:StorageAreaCreate.sort_order=StorageArea.sort_order",
    "app.schemas.inventory:StorageAreaUpdate.sort_order=StorageArea.sort_order",
    # app.schemas.knowledge_test
    "app.schemas.knowledge_test:QuestionWrite.sort_order=AdminHoursCategory.sort_order",
    # app.schemas.location
    "app.schemas.location:LocationBase.capacity=Location.capacity",
    "app.schemas.location:LocationUpdate.capacity=Location.capacity",
    # app.schemas.medical_screening
    "app.schemas.medical_screening:ScreeningRequirementBase.frequency_months=ScreeningRequirement.frequency_months",
    "app.schemas.medical_screening:ScreeningRequirementBase.grace_period_days=ScreeningRequirement.grace_period_days",
    # app.schemas.membership_pipeline
    "app.schemas.membership_pipeline:PipelineStepBase.inactivity_timeout_days=MembershipPipelineStep.inactivity_timeout_days",
    "app.schemas.membership_pipeline:PipelineStepBase.sort_order=MembershipPipelineStep.sort_order",
    "app.schemas.membership_pipeline:PipelineStepUpdate.inactivity_timeout_days=MembershipPipelineStep.inactivity_timeout_days",
    "app.schemas.membership_pipeline:PipelineStepUpdate.sort_order=MembershipPipelineStep.sort_order",
    # app.schemas.minute
    "app.schemas.minute:MinutesUpdate.expected_version=MeetingMinutes.edit_version",
    "app.schemas.minute:MotionBase.votes_abstain=Motion.votes_abstain",
    "app.schemas.minute:MotionBase.votes_against=Motion.votes_against",
    "app.schemas.minute:MotionBase.votes_for=Motion.votes_for",
    "app.schemas.minute:MotionBase.votes_recused=Motion.votes_recused",
    "app.schemas.minute:MotionCreate.order=Motion.order",
    "app.schemas.minute:MotionUpdate.order=Motion.order",
    "app.schemas.minute:MotionUpdate.votes_abstain=Motion.votes_abstain",
    "app.schemas.minute:MotionUpdate.votes_against=Motion.votes_against",
    "app.schemas.minute:MotionUpdate.votes_for=Motion.votes_for",
    "app.schemas.minute:MotionUpdate.votes_recused=Motion.votes_recused",
    "app.schemas.minute:SectionEntry.order=Motion.order",
    "app.schemas.minute:TemplateSectionEntry.order=Motion.order",
    # app.schemas.operational_rank
    "app.schemas.operational_rank:RankCreate.sort_order=OperationalRank.sort_order",
    "app.schemas.operational_rank:RankReorderItem.sort_order=AdminHoursCategory.sort_order",
    "app.schemas.operational_rank:RankUpdate.sort_order=OperationalRank.sort_order",
    # app.schemas.org_chart
    "app.schemas.org_chart:OrgChartNodeMove.position=InventoryItemPin.position",
    # app.schemas.organization
    "app.schemas.organization:MembershipTier.sort_order=AdminHoursCategory.sort_order",
    # app.schemas.reimbursement_request
    "app.schemas.reimbursement_request:CompletionDecision.claim_number=ReimbursementRequest.completion_claim_number",
    # app.schemas.reports
    "app.schemas.reports:SavedReportCreate.schedule_day=SavedReport.schedule_day",
    "app.schemas.reports:SavedReportUpdate.schedule_day=SavedReport.schedule_day",
    # app.schemas.scheduling
    "app.schemas.scheduling:ShiftCreate.min_staffing=Shift.min_staffing",
    "app.schemas.scheduling:ShiftPatternCreate.days_off=ShiftPattern.days_off",
    "app.schemas.scheduling:ShiftPatternCreate.days_on=ShiftPattern.days_on",
    "app.schemas.scheduling:ShiftPatternCreate.rotation_days=ShiftPattern.rotation_days",
    "app.schemas.scheduling:ShiftPatternUpdate.days_off=ShiftPattern.days_off",
    "app.schemas.scheduling:ShiftPatternUpdate.days_on=ShiftPattern.days_on",
    "app.schemas.scheduling:ShiftPatternUpdate.rotation_days=ShiftPattern.rotation_days",
    "app.schemas.scheduling:ShiftTemplateCreate.duration_hours=ShiftTemplate.duration_hours",
    "app.schemas.scheduling:ShiftTemplateCreate.min_staffing=ShiftTemplate.min_staffing",
    "app.schemas.scheduling:ShiftTemplateUpdate.duration_hours=ShiftTemplate.duration_hours",
    "app.schemas.scheduling:ShiftTemplateUpdate.min_staffing=ShiftTemplate.min_staffing",
    "app.schemas.scheduling:ShiftUpdate.min_staffing=Shift.min_staffing",
    # app.schemas.shift_completion
    "app.schemas.shift_completion:BatchShiftReportCreate.calls_responded=ShiftCompletionReport.calls_responded",
    "app.schemas.shift_completion:ShiftCompletionReportCreate.calls_responded=ShiftCompletionReport.calls_responded",
    "app.schemas.shift_completion:ShiftCompletionReportUpdate.calls_responded=ShiftCompletionReport.calls_responded",
    # app.schemas.skills_testing
    "app.schemas.skills_testing:CriterionResultSchema.score=ExternalTrainingImport.score",
    "app.schemas.skills_testing:SkillCriterionSchema.passing_score=KnowledgeTest.passing_score",
    "app.schemas.skills_testing:SkillCriterionSchema.sort_order=AdminHoursCategory.sort_order",
    "app.schemas.skills_testing:SkillCriterionSchema.time_limit_seconds=SkillTemplate.time_limit_seconds",
    "app.schemas.skills_testing:SkillTemplateCreate.time_limit_seconds=SkillTemplate.time_limit_seconds",
    "app.schemas.skills_testing:SkillTemplateSectionSchema.sort_order=AdminHoursCategory.sort_order",
    "app.schemas.skills_testing:SkillTemplateUpdate.time_limit_seconds=SkillTemplate.time_limit_seconds",
    "app.schemas.skills_testing:SkillTestUpdate.elapsed_seconds=SkillTest.elapsed_seconds",
    # app.schemas.storefront
    "app.schemas.storefront:StoreOrderPaymentRecord.amount=StorePaymentEvent.amount",
    "app.schemas.storefront:StoreOrderRefund.amount=StorePaymentEvent.amount",
    "app.schemas.storefront:StoreProductBase.cost=StoreProduct.cost",
    "app.schemas.storefront:StoreProductBase.max_per_member=StoreProduct.max_per_member",
    "app.schemas.storefront:StoreProductBase.personalization_price=StoreProduct.personalization_price",
    "app.schemas.storefront:StoreProductBase.price=StoreProduct.price",
    "app.schemas.storefront:StoreProductBase.sort_order=StoreProduct.sort_order",
    "app.schemas.storefront:StoreProductBase.stock_quantity=StoreProduct.stock_quantity",
    "app.schemas.storefront:StoreProductUpdate.cost=StoreProduct.cost",
    "app.schemas.storefront:StoreProductUpdate.max_per_member=StoreProduct.max_per_member",
    "app.schemas.storefront:StoreProductUpdate.personalization_price=StoreProduct.personalization_price",
    "app.schemas.storefront:StoreProductUpdate.price=StoreProduct.price",
    "app.schemas.storefront:StoreProductUpdate.sort_order=StoreProduct.sort_order",
    "app.schemas.storefront:StoreProductUpdate.stock_quantity=StoreProduct.stock_quantity",
    "app.schemas.storefront:StoreProductVariantCreate.price_delta=StoreProductVariant.price_delta",
    "app.schemas.storefront:StoreProductVariantCreate.sort_order=StoreProductVariant.sort_order",
    "app.schemas.storefront:StoreProductVariantCreate.stock_quantity=StoreProductVariant.stock_quantity",
    "app.schemas.storefront:StoreSettingsUpdate.shipping_flat_rate=StoreSettings.shipping_flat_rate",
    "app.schemas.storefront:StoreWindowOfferingInput.max_per_member=StoreProduct.max_per_member",
    "app.schemas.storefront:StoreWindowOfferingInput.price_override=StoreWindowProduct.price_override",
    "app.schemas.storefront:StoreWindowOfferingInput.quantity_limit=StoreWindowProduct.quantity_limit",
    "app.schemas.storefront:StoreWindowOfferingInput.sort_order=AdminHoursCategory.sort_order",
    # app.schemas.training
    "app.schemas.training:BulkTrainingRecordEntry.credit_hours=TrainingRecord.credit_hours",
    "app.schemas.training:BulkTrainingRecordEntry.hours_completed=TrainingRecord.hours_completed",
    "app.schemas.training:HistoricalImportParsedRow.credit_hours=CourseClass.credit_hours",
    "app.schemas.training:HistoricalImportParsedRow.hours_completed=RenewalTask.hours_completed",
    "app.schemas.training:HistoricalImportParsedRow.score=ExternalTrainingImport.score",
    "app.schemas.training:TrainingCategoryBase.sort_order=TrainingCategory.sort_order",
    "app.schemas.training:TrainingCategoryUpdate.sort_order=TrainingCategory.sort_order",
    "app.schemas.training:TrainingCourseBase.credit_hours=TrainingCourse.credit_hours",
    "app.schemas.training:TrainingCourseBase.duration_hours=TrainingCourse.duration_hours",
    "app.schemas.training:TrainingCourseBase.max_participants=TrainingCourse.max_participants",
    "app.schemas.training:TrainingCourseUpdate.credit_hours=TrainingCourse.credit_hours",
    "app.schemas.training:TrainingCourseUpdate.duration_hours=TrainingCourse.duration_hours",
    "app.schemas.training:TrainingCourseUpdate.max_participants=TrainingCourse.max_participants",
    "app.schemas.training:TrainingRecordBase.credit_hours=TrainingRecord.credit_hours",
    "app.schemas.training:TrainingRecordBase.hours_completed=TrainingRecord.hours_completed",
    "app.schemas.training:TrainingRecordBase.passing_score=TrainingRecord.passing_score",
    "app.schemas.training:TrainingRecordBase.score=TrainingRecord.score",
    "app.schemas.training:TrainingRecordUpdate.credit_hours=TrainingRecord.credit_hours",
    "app.schemas.training:TrainingRecordUpdate.hours_completed=TrainingRecord.hours_completed",
    "app.schemas.training:TrainingRecordUpdate.passing_score=TrainingRecord.passing_score",
    "app.schemas.training:TrainingRecordUpdate.score=TrainingRecord.score",
    "app.schemas.training:TrainingRequirementBase.max_attempts=TrainingRequirement.max_attempts",
    "app.schemas.training:TrainingRequirementBase.required_calls=TrainingRequirement.required_calls",
    "app.schemas.training:TrainingRequirementBase.required_hours=TrainingRequirement.required_hours",
    "app.schemas.training:TrainingRequirementBase.required_shifts=TrainingRequirement.required_shifts",
    "app.schemas.training:TrainingRequirementBase.required_refusals=TrainingRequirement.required_refusals",
    "app.schemas.training:TrainingRequirementBase.required_transports=TrainingRequirement.required_transports",
    "app.schemas.training:TrainingRequirementBase.time_limit_days=TrainingRequirement.time_limit_days",
    "app.schemas.training:TrainingRequirementUpdate.max_attempts=TrainingRequirement.max_attempts",
    "app.schemas.training:TrainingRequirementUpdate.required_calls=TrainingRequirement.required_calls",
    "app.schemas.training:TrainingRequirementUpdate.required_hours=TrainingRequirement.required_hours",
    "app.schemas.training:TrainingRequirementUpdate.required_shifts=TrainingRequirement.required_shifts",
    "app.schemas.training:TrainingRequirementUpdate.required_refusals=TrainingRequirement.required_refusals",
    "app.schemas.training:TrainingRequirementUpdate.required_transports=TrainingRequirement.required_transports",
    "app.schemas.training:TrainingRequirementUpdate.time_limit_days=TrainingRequirement.time_limit_days",
    # app.schemas.training_enhancements
    "app.schemas.training_enhancements:MultiAgencyTrainingBase.total_participants=MultiAgencyTraining.total_participants",
    "app.schemas.training_enhancements:MultiAgencyTrainingUpdate.total_participants=MultiAgencyTraining.total_participants",
    "app.schemas.training_enhancements:RecertificationPathwayBase.max_lapse_days=RecertificationPathway.max_lapse_days",
    "app.schemas.training_enhancements:RecertificationPathwayBase.required_hours=RecertificationPathway.required_hours",
    "app.schemas.training_enhancements:RecertificationPathwayUpdate.max_lapse_days=RecertificationPathway.max_lapse_days",
    "app.schemas.training_enhancements:RecertificationPathwayUpdate.required_hours=RecertificationPathway.required_hours",
    # app.schemas.training_program
    "app.schemas.training_program:ProgramBuildPhaseInput.phase_number=ProgramPhase.phase_number",
    "app.schemas.training_program:ProgramBuildPhaseInput.time_limit_days=ProgramPhase.time_limit_days",
    "app.schemas.training_program:ProgramBuildRequirementInput.max_attempts=TrainingRequirement.max_attempts",
    "app.schemas.training_program:ProgramBuildRequirementInput.required_calls=TrainingRequirement.required_calls",
    "app.schemas.training_program:ProgramBuildRequirementInput.required_hours=RecertificationPathway.required_hours",
    "app.schemas.training_program:ProgramBuildRequirementInput.required_shifts=TrainingRequirement.required_shifts",
    "app.schemas.training_program:ProgramBuildRequirementInput.required_refusals=TrainingRequirement.required_refusals",
    "app.schemas.training_program:ProgramBuildRequirementInput.required_transports=TrainingRequirement.required_transports",
    "app.schemas.training_program:ProgramBuildRequirementInput.sort_order=AdminHoursCategory.sort_order",
    "app.schemas.training_program:ProgramPhaseBase.phase_number=ProgramPhase.phase_number",
    "app.schemas.training_program:ProgramPhaseBase.time_limit_days=ProgramPhase.time_limit_days",
    "app.schemas.training_program:ProgramPhaseUpdate.phase_number=ProgramPhase.phase_number",
    "app.schemas.training_program:ProgramPhaseUpdate.time_limit_days=ProgramPhase.time_limit_days",
    "app.schemas.training_program:ProgramRequirementBase.sort_order=ProgramRequirement.sort_order",
    "app.schemas.training_program:ProgramRequirementUpdate.sort_order=ProgramRequirement.sort_order",
    "app.schemas.training_program:RequirementProgressUpdate.progress_value=RequirementProgress.progress_value",
    "app.schemas.training_program:TrainingProgramBase.time_limit_days=TrainingProgram.time_limit_days",
    "app.schemas.training_program:TrainingProgramBase.warning_days_before=TrainingProgram.warning_days_before",
    "app.schemas.training_program:TrainingProgramUpdate.time_limit_days=TrainingProgram.time_limit_days",
    "app.schemas.training_program:TrainingProgramUpdate.warning_days_before=TrainingProgram.warning_days_before",
    "app.schemas.training_program:TrainingRequirementEnhancedBase.max_attempts=TrainingRequirement.max_attempts",
    "app.schemas.training_program:TrainingRequirementEnhancedBase.required_calls=TrainingRequirement.required_calls",
    "app.schemas.training_program:TrainingRequirementEnhancedBase.required_hours=RecertificationPathway.required_hours",
    "app.schemas.training_program:TrainingRequirementEnhancedBase.required_shifts=TrainingRequirement.required_shifts",
    "app.schemas.training_program:TrainingRequirementEnhancedBase.required_refusals=TrainingRequirement.required_refusals",
    "app.schemas.training_program:TrainingRequirementEnhancedBase.required_transports=TrainingRequirement.required_transports",
    "app.schemas.training_program:TrainingRequirementEnhancedBase.time_limit_days=ProgramPhase.time_limit_days",
    "app.schemas.training_program:TrainingRequirementEnhancedUpdate.max_attempts=TrainingRequirement.max_attempts",
    "app.schemas.training_program:TrainingRequirementEnhancedUpdate.required_calls=TrainingRequirement.required_calls",
    "app.schemas.training_program:TrainingRequirementEnhancedUpdate.required_hours=RecertificationPathway.required_hours",
    "app.schemas.training_program:TrainingRequirementEnhancedUpdate.required_shifts=TrainingRequirement.required_shifts",
    "app.schemas.training_program:TrainingRequirementEnhancedUpdate.required_refusals=TrainingRequirement.required_refusals",
    "app.schemas.training_program:TrainingRequirementEnhancedUpdate.required_transports=TrainingRequirement.required_transports",
    "app.schemas.training_program:TrainingRequirementEnhancedUpdate.time_limit_days=ProgramPhase.time_limit_days",
    # app.schemas.training_session
    "app.schemas.training_session:AttendeeApprovalData.override_duration_minutes=EventRSVP.override_duration_minutes",
    "app.schemas.training_session:TrainingSessionCreate.check_in_minutes_after=Event.check_in_minutes_after",
    "app.schemas.training_session:TrainingSessionCreate.check_in_minutes_before=Event.check_in_minutes_before",
    "app.schemas.training_session:TrainingSessionCreate.credit_hours=TrainingSession.credit_hours",
    "app.schemas.training_session:TrainingSessionCreate.max_attendees=Event.max_attendees",
    # app.schemas.training_submission
    "app.schemas.training_submission:CrewTrainingCreate.hours_completed=RenewalTask.hours_completed",
    "app.schemas.training_submission:SelfReportConfigUpdate.auto_approve_under_hours=SelfReportConfig.auto_approve_under_hours",
    "app.schemas.training_submission:SelfReportConfigUpdate.max_hours_per_submission=SelfReportConfig.max_hours_per_submission",
    "app.schemas.training_submission:SubmissionReviewRequest.override_credit_hours=TrainingSubmission.credit_hours",
    "app.schemas.training_submission:SubmissionReviewRequest.override_hours=TrainingSubmission.hours_completed",
    "app.schemas.training_submission:TrainingSubmissionCreate.credit_hours=TrainingSubmission.credit_hours",
    "app.schemas.training_submission:TrainingSubmissionCreate.hours_completed=TrainingSubmission.hours_completed",
    "app.schemas.training_submission:TrainingSubmissionUpdate.credit_hours=TrainingSubmission.credit_hours",
    "app.schemas.training_submission:TrainingSubmissionUpdate.hours_completed=TrainingSubmission.hours_completed",
]

# JSON: stored inside a JSON column or settings document, which has no numeric limit.
# COMPARED: only compared with a stored value. TRANSIENT: never stored.
# SERVICE_VALIDATED: the service rejects out-of-range values before using them.
# ARITHMETIC: feeds date arithmetic, so the right limit is a business rule, not a column.
_JSON = (
    "JSON",
    "stored inside a JSON column or settings document; no numeric column limit",
)
NOT_COLUMN_BACKED = {
    "app.schemas.finance:BudgetRequestReminderSettingsUpdate.offsets_days": (
        "JSON",
        "stored in organizations.settings['finance']; the schema's validator keeps each day between 0 and 60 and the list to five",
    ),
    "app.schemas.organization:MembershipIdSettings.next_number": (
        "SERVICE_VALIDATED",
        "MembershipIdSettings._pattern_is_usable refuses a number whose formatted id overflows the 50-character column",
    ),
    "app.schemas.organization:MembershipIdSettings.start_number": (
        "SERVICE_VALIDATED",
        "MembershipIdSettings._pattern_is_usable refuses a number whose formatted id overflows the 50-character column",
    ),
    "app.schemas.organization:QuorumRuleSettings.threshold": (
        "JSON",
        "stored in organizations.settings['quorum_config']; the schema's validator keeps a percentage above 0 and up to 100, and a number of members to 100,000",
    ),
}


# GF-9: grants and fundraising money, bounded below the column on the request
# schemas (a donation or pledge above $0 and at most $1,000,000; everything else
# at most $100,000,000). See app/schemas/grant.py, MAX_GIFT_AMOUNT / MAX_AMOUNT.
POLICY_BOUNDED = [
    # MAX_VALIDITY_MONTHS: beyond it an expiry date runs past what a date holds.
    "app.schemas.training:TrainingCourseBase.expiration_months=TrainingCourse.expiration_months",
    "app.schemas.training:TrainingCourseUpdate.expiration_months=TrainingCourse.expiration_months",
    "app.schemas.training_enhancements:RecertificationPathwayBase.new_expiration_months=RecertificationPathway.new_expiration_months",
    "app.schemas.training_enhancements:RecertificationPathwayUpdate.new_expiration_months=RecertificationPathway.new_expiration_months",
    "app.schemas.training_session:TrainingSessionCreate.expiration_months=TrainingSession.expiration_months",
    # Owner decision MS2-20: beyond these a typo reads as never due.
    "app.schemas.medical_screening:ScreeningRequirementCreate.frequency_months=ScreeningRequirement.frequency_months",
    "app.schemas.medical_screening:ScreeningRequirementCreate.grace_period_days=ScreeningRequirement.grace_period_days",
    "app.schemas.medical_screening:ScreeningRequirementUpdate.frequency_months=ScreeningRequirement.frequency_months",
    "app.schemas.medical_screening:ScreeningRequirementUpdate.grace_period_days=ScreeningRequirement.grace_period_days",
    # A template or series may not run longer than an event may (30 days), nor
    # open or keep check-in open longer than an event may (a day): see
    # MAX_EVENT_DURATION_MINUTES and MAX_CHECK_IN_MARGIN_MINUTES.
    "app.schemas.event:EventDefaultsUpdate.check_in_minutes_after=Event.check_in_minutes_after",
    "app.schemas.event:EventDefaultsUpdate.check_in_minutes_before=Event.check_in_minutes_before",
    "app.schemas.event:EventTemplateCreate.check_in_minutes_after=EventTemplate.check_in_minutes_after",
    "app.schemas.event:EventTemplateCreate.check_in_minutes_before=EventTemplate.check_in_minutes_before",
    "app.schemas.event:EventTemplateCreate.default_duration_minutes=EventTemplate.default_duration_minutes",
    "app.schemas.event:EventTemplateUpdate.check_in_minutes_after=EventTemplate.check_in_minutes_after",
    "app.schemas.event:EventTemplateUpdate.check_in_minutes_before=EventTemplate.check_in_minutes_before",
    "app.schemas.event:EventTemplateUpdate.default_duration_minutes=EventTemplate.default_duration_minutes",
    "app.schemas.event:RecurringEventCreate.check_in_minutes_after=Event.check_in_minutes_after",
    "app.schemas.event:RecurringEventCreate.check_in_minutes_before=Event.check_in_minutes_before",
    # A week ordinal is 1 to 5 or -1 (app/schemas/recurrence_fields.py): no month
    # has any other, so the column's range was never the right bound for it.
    "app.schemas.event:RecurringEventCreate.recurrence_week_ordinal=Event.recurrence_week_ordinal",
    "app.schemas.training_session:RecurringTrainingSessionCreate.recurrence_week_ordinal=Event.recurrence_week_ordinal",
    "app.schemas.grant:CampaignUpdate.goal_amount=FundraisingCampaign.goal_amount",
    "app.schemas.grant:CampaignUpdate.minimum_donation=FundraisingCampaign.minimum_donation",
    "app.schemas.grant:DonationUpdate.amount=Donation.amount",
    "app.schemas.grant:FundraisingEventUpdate.actual_revenue=FundraisingEvent.actual_revenue",
    "app.schemas.grant:FundraisingEventUpdate.expenses=FundraisingEvent.expenses",
    "app.schemas.grant:FundraisingEventUpdate.revenue_goal=FundraisingEvent.revenue_goal",
    "app.schemas.grant:FundraisingEventUpdate.ticket_price=FundraisingEvent.ticket_price",
    "app.schemas.grant:GrantApplicationUpdate.amount_awarded=GrantApplication.amount_awarded",
    "app.schemas.grant:GrantApplicationUpdate.amount_requested=GrantApplication.amount_requested",
    "app.schemas.grant:GrantApplicationUpdate.match_amount=GrantApplication.match_amount",
    "app.schemas.grant:GrantBudgetItemUpdate.amount_budgeted=Budget.amount_budgeted",
    "app.schemas.grant:GrantBudgetItemUpdate.federal_share=GrantBudgetItem.federal_share",
    "app.schemas.grant:GrantBudgetItemUpdate.local_match=GrantBudgetItem.local_match",
    "app.schemas.grant:GrantExpenditureUpdate.amount=GrantExpenditure.amount",
    "app.schemas.grant:GrantOpportunityUpdate.typical_award_max=GrantOpportunity.typical_award_max",
    "app.schemas.grant:GrantOpportunityUpdate.typical_award_min=GrantOpportunity.typical_award_min",
    "app.schemas.grant:PledgeUpdate.fulfilled_amount=Pledge.fulfilled_amount",
    "app.schemas.grant:PledgeUpdate.pledged_amount=Pledge.pledged_amount",
    # SCH2-30: an attendance edit is 0 to 48 hours, close-out's ceiling for
    # manual hours; the 32-bit column would hold a negative duration that every
    # hours total then subtracted.
    "app.schemas.scheduling:ShiftAttendanceUpdate.duration_minutes=ShiftAttendance.duration_minutes",
]


# Request fields with no column behind them whose valid range is fixed by what they mean
# (a TCP port, a calendar quarter, a weekday number, a percentage) or by a technical ceiling
# (a count or score stored in JSON can still exceed what a client or the database can
# represent). Each row is ``key: (shape, refused, accepted)`` -- the values the bound must
# accept at both ends and the ones just past them it must refuse. ``shape`` says how the
# value sits in the field: alone, as a list element, or as a dict value.
# The reminder lead times (30 days, i.e. 30 days or 720 hours; app/schemas/reminder_limits.py)
# are a department rule the owner chose. A class shift is limited to 14 days either way (MAX_COHORT_SHIFT_DAYS), also an owner's rule.
MAX32 = 2**31 - 1
MIN32 = -(2**31)
FLOAT32 = 3.4e38
MAX_GIFT = Decimal("1000000")

_RANGES = {
    "quarter": ("scalar", [1, 4], [0, 5]),
    "pct": ("scalar", [1, 100], [0, 101]),
    "port": ("scalar", [1, 65535], [0, 65536]),
    "weekday": ("list", [0, 6], [-1, 7]),
    "pos_i32": ("scalar", [1, MAX32], [0, MAX32 + 1]),
    "nonneg_i32": ("scalar", [0, MAX32], [-1, MAX32 + 1]),
    "count_map": ("dict", [0, MAX32], [-1, MAX32 + 1]),
    "minutes_map": ("dict", [0, 1440], [-1, 1441]),
    "gift_list": ("list", [Decimal("0.01"), MAX_GIFT], [0, MAX_GIFT + Decimal("0.01")]),
    "lead_days": ("list", [0, 30], [-1, 31]),
    "lead_hours": ("list", [0, 720], [-1, 721]),
    "shift_days": ("scalar", [-14, 14], [-15, 15]),
    "float_any": ("scalar", [-FLOAT32, FLOAT32], [-2 * FLOAT32, 2 * FLOAT32]),
    "float_nonneg": ("scalar", [0, FLOAT32], [-1, 2 * FLOAT32]),
    "float_pos": ("scalar", [1, FLOAT32], [0, 2 * FLOAT32]),
    "i32_any": ("scalar", [MIN32, MAX32], [MIN32 - 1, MAX32 + 1]),
}

DOMAIN_BOUNDED = {
    "app.schemas.course_cohort:CohortShiftRequest.days": _RANGES["shift_days"],
    "app.api.v1.endpoints.elections:ElectionSettingsUpdate.default_quorum_value": _RANGES[
        "pos_i32"
    ],
    "app.schemas.compliance_config:ComplianceConfigCreate.notify_days_before_deadline": _RANGES[
        "lead_days"
    ],
    "app.schemas.compliance_config:ComplianceConfigUpdate.notify_days_before_deadline": _RANGES[
        "lead_days"
    ],
    "app.schemas.event:EmailTriggerConfig.days": _RANGES["lead_days"],
    "app.schemas.training_program:ReminderConditionsRequest.days_before_deadline": _RANGES[
        "lead_days"
    ],
    "app.schemas.event:EventCreate.reminder_schedule": _RANGES["lead_hours"],
    "app.schemas.event:EventDefaultsUpdate.reminder_schedule": _RANGES["lead_hours"],
    "app.schemas.event:EventTemplateCreate.reminder_schedule": _RANGES["lead_hours"],
    "app.schemas.event:EventTemplateUpdate.reminder_schedule": _RANGES["lead_hours"],
    "app.schemas.event:EventUpdate.reminder_schedule": _RANGES["lead_hours"],
    "app.schemas.event:RecurringEventCreate.reminder_schedule": _RANGES["lead_hours"],
    "app.api.v1.endpoints.compliance_officer:AttestationCreate.period_quarter": _RANGES[
        "quarter"
    ],
    "app.api.v1.endpoints.elections:ElectionSettingsUpdate.default_victory_percentage": _RANGES[
        "pct"
    ],
    "app.schemas.organization:EmailServiceSettings.smtp_port": _RANGES["port"],
    "app.schemas.course_cohort:CohortScheduleConfig.meeting_days": _RANGES["weekday"],
    "app.schemas.course_cohort:CourseClassAutofill.meeting_days": _RANGES["weekday"],
    "app.schemas.event:RecurringEventCreate.recurrence_custom_days": _RANGES["weekday"],
    "app.schemas.training_session:RecurringTrainingSessionCreate.recurrence_custom_days": _RANGES[
        "weekday"
    ],
    "app.schemas.course_cohort:CohortShiftRequest.from_sequence": _RANGES["pos_i32"],
    "app.schemas.election:BallotItem.required_for_approval": _RANGES["pos_i32"],
    "app.schemas.election:PositionEligibility.min_votes_required": _RANGES[
        "nonneg_i32"
    ],
    "app.schemas.organization:MembershipTier.years_required": _RANGES["nonneg_i32"],
    "app.schemas.event:RequestPipelineUpdate.public_daily_limit": _RANGES["pos_i32"],
    "app.schemas.event:RequestPipelineUpdate.min_lead_time_days": _RANGES["nonneg_i32"],
    "app.schemas.grant:CampaignUpdate.suggested_amounts": _RANGES["gift_list"],
    "app.schemas.scheduling:CloseoutCallsRequest.reported_call_types": _RANGES[
        "count_map"
    ],
    "app.schemas.scheduling:ShiftFinalizeRequest.reported_call_types": _RANGES[
        "count_map"
    ],
    "app.schemas.scheduling:SchedulingFeatureSettings.call_type_usage": _RANGES[
        "count_map"
    ],
    "app.schemas.skills_testing:CriterionResultSchema.time_seconds": _RANGES[
        "nonneg_i32"
    ],
    "app.schemas.skills_testing:SectionResultSchema.section_score": _RANGES[
        "float_any"
    ],
    "app.schemas.skills_testing:SkillCriterionSchema.max_score": _RANGES[
        "float_nonneg"
    ],
    "app.schemas.skills_testing:SkillCriterionSchema.deduction_points": _RANGES[
        "float_pos"
    ],
    "app.schemas.skills_testing:SkillTestCreate.expected_template_version": _RANGES[
        "pos_i32"
    ],
    "app.schemas.skills_testing:SkillTestUpdate.expected_version": _RANGES["pos_i32"],
    "app.schemas.training:HistoricalImportParsedRow.row_number": _RANGES["pos_i32"],
    "app.schemas.training_enhancements:ParticipatingOrganization.participant_count": _RANGES[
        "nonneg_i32"
    ],
    "app.schemas.training_session:AttendeeApprovalData.calculated_duration_minutes": _RANGES[
        "i32_any"
    ],
    "app.schemas.grant:CampaignCreate.suggested_amounts": _RANGES["gift_list"],
    # Each value becomes its own row's quantity / minutes column, whose check
    # constraints (quantity >= 0; minutes 0..1440, a day) fix the range; the
    # column-backed check cannot follow a dict value to a column.
    "app.schemas.crr:CrrActivityCreate.counts": _RANGES["count_map"],
    "app.schemas.crr:CrrActivityUpdate.counts": _RANGES["count_map"],
    "app.schemas.crr:CrrActivityCreate.members": _RANGES["minutes_map"],
}
