
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "accommodations": {
                  Row: {
                    "candidate_id": string,"declaration_id": string,"declared_at": string,"id": string,"invitation_id": string,"key_version": number,"org_id": string,"payload_ct": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "candidate_id": string,"declaration_id": string,"declared_at": string,"id"?: string,"invitation_id": string,"key_version": number,"org_id": string,"payload_ct": string,"workspace_id": string
                  }
                  Update: {
                    "candidate_id"?: string,"declaration_id"?: string,"declared_at"?: string,"id"?: string,"invitation_id"?: string,"key_version"?: number,"org_id"?: string,"payload_ct"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "accommodations_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accommodations_org_id_invitation_id_workspace_id_fkey"
      columns: ["org_id","invitation_id","workspace_id"]
isOneToOne: false
      referencedRelation: "invitations"
      referencedColumns: ["org_id","id","workspace_id"]
    }
                  ]
                },"ai_draft_jobs": {
                  Row: {
                    "completed_at": string | null,"count": number,"created_at": string,"difficulty": number,"drafts_created": number,"drafts_discarded": number,"error_code": string | null,"format": Database["public"]['Enums']["section_format"],"id": string,"model_id": string,"org_id": string,"prompt_version": string,"provider": string,"requested_by": string | null,"skill_key": string,"status": string,"topic_sha256": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "completed_at"?: string | null,"count": number,"created_at"?: string,"difficulty": number,"drafts_created"?: number,"drafts_discarded"?: number,"error_code"?: string | null,"format": Database["public"]['Enums']["section_format"],"id"?: string,"model_id": string,"org_id": string,"prompt_version": string,"provider": string,"requested_by"?: string | null,"skill_key": string,"status"?: string,"topic_sha256": string,"workspace_id": string
                  }
                  Update: {
                    "completed_at"?: string | null,"count"?: number,"created_at"?: string,"difficulty"?: number,"drafts_created"?: number,"drafts_discarded"?: number,"error_code"?: string | null,"format"?: Database["public"]['Enums']["section_format"],"id"?: string,"model_id"?: string,"org_id"?: string,"prompt_version"?: string,"provider"?: string,"requested_by"?: string | null,"skill_key"?: string,"status"?: string,"topic_sha256"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_draft_jobs_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ai_draft_jobs_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"assignments": {
                  Row: {
                    "as_role": Database["public"]['Enums']["org_role"],"created_at": string,"created_by": string | null,"id": string,"membership_id": string,"org_id": string,"scope": string,"test_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "as_role": Database["public"]['Enums']["org_role"],"created_at"?: string,"created_by"?: string | null,"id"?: string,"membership_id": string,"org_id": string,"scope"?: string,"test_id": string,"workspace_id": string
                  }
                  Update: {
                    "as_role"?: Database["public"]['Enums']["org_role"],"created_at"?: string,"created_by"?: string | null,"id"?: string,"membership_id"?: string,"org_id"?: string,"scope"?: string,"test_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "assignments_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "assignments_org_id_membership_id_fkey"
      columns: ["org_id","membership_id"]
isOneToOne: false
      referencedRelation: "memberships"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "assignments_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "assignments_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"audit_log": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_log_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_log_2026_10": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2026_11": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2026_12": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2027_01": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2027_02": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2027_03": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2027_04": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2027_05": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2027_06": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2027_07": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2027_08": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2027_09": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2027_10": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2027_11": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_2027_12": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log_default": {
                  Row: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles": (Database["public"]['Enums']["org_role"])[],"actor_user_id": string | null,"candidate_id": string | null,"details": NonNullable<Json>,"id": string,"object_id": string | null,"object_table": string | null,"occurred_at": string,"org_id": string,"request_id": string | null,"staff_grant_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_kind": Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id": string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_kind"?: Database["public"]['Enums']["actor_kind"],"actor_roles"?: (Database["public"]['Enums']["org_role"])[],"actor_user_id"?: string | null,"candidate_id"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"object_id"?: string | null,"object_table"?: string | null,"occurred_at"?: string,"org_id"?: string,"request_id"?: string | null,"staff_grant_id"?: string | null,"workspace_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"candidate_contacts": {
                  Row: {
                    "candidate_id": string,"created_at": string,"email_bidx": string,"email_ct": string,"email_hint": string,"key_version": number,"org_id": string,"phone_bidx": string | null,"phone_ct": string | null,"phone_hint": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "candidate_id": string,"created_at"?: string,"email_bidx": string,"email_ct": string,"email_hint": string,"key_version": number,"org_id": string,"phone_bidx"?: string | null,"phone_ct"?: string | null,"phone_hint"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "candidate_id"?: string,"created_at"?: string,"email_bidx"?: string,"email_ct"?: string,"email_hint"?: string,"key_version"?: number,"org_id"?: string,"phone_bidx"?: string | null,"phone_ct"?: string | null,"phone_hint"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "candidate_contacts_org_id_candidate_id_workspace_id_fkey"
      columns: ["org_id","candidate_id","workspace_id"]
isOneToOne: false
      referencedRelation: "candidates"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "candidate_contacts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"candidates": {
                  Row: {
                    "contact_fingerprint": string,"created_at": string,"created_by": string | null,"full_name_ct": string,"id": string,"key_version": number,"org_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "contact_fingerprint": string,"created_at"?: string,"created_by"?: string | null,"full_name_ct": string,"id"?: string,"key_version": number,"org_id": string,"workspace_id": string
                  }
                  Update: {
                    "contact_fingerprint"?: string,"created_at"?: string,"created_by"?: string | null,"full_name_ct"?: string,"id"?: string,"key_version"?: number,"org_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "candidates_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "candidates_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"consents": {
                  Row: {
                    "event": string,"id": string,"invitation_id": string,"language": string,"notice_version_id": string,"occurred_at": string,"org_id": string,"org_policies_version": number | null,"rendered_sha256": string,"renderer": string | null,"ruleset_version_id": string,"test_id": string,"test_version_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event"?: string,"id"?: string,"invitation_id": string,"language": string,"notice_version_id": string,"occurred_at"?: string,"org_id": string,"org_policies_version"?: number | null,"rendered_sha256": string,"renderer"?: string | null,"ruleset_version_id": string,"test_id": string,"test_version_id": string,"workspace_id": string
                  }
                  Update: {
                    "event"?: string,"id"?: string,"invitation_id"?: string,"language"?: string,"notice_version_id"?: string,"occurred_at"?: string,"org_id"?: string,"org_policies_version"?: number | null,"rendered_sha256"?: string,"renderer"?: string | null,"ruleset_version_id"?: string,"test_id"?: string,"test_version_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "consents_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "consents_org_id_invitation_id_test_version_id_fkey"
      columns: ["org_id","invitation_id","test_version_id"]
isOneToOne: false
      referencedRelation: "invitations"
      referencedColumns: ["org_id","id","test_version_id"]
    },{
      foreignKeyName: "consents_org_id_notice_version_id_fkey"
      columns: ["org_id","notice_version_id"]
isOneToOne: false
      referencedRelation: "notice_versions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "consents_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "consents_org_id_test_version_id_ruleset_version_id_fkey"
      columns: ["org_id","test_version_id","ruleset_version_id"]
isOneToOne: false
      referencedRelation: "test_versions"
      referencedColumns: ["org_id","id","ruleset_version_id"]
    },{
      foreignKeyName: "consents_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "consents_org_policy_version_fk"
      columns: ["org_id","org_policies_version"]
isOneToOne: false
      referencedRelation: "org_policy_versions"
      referencedColumns: ["org_id","version"]
    }
                  ]
                },"diary_entries": {
                  Row: {
                    "kind": string,"occurred_at": string,"org_id": string,"seq": number,"session_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "kind": string,"occurred_at": string,"org_id": string,"seq": number,"session_id": string,"workspace_id": string
                  }
                  Update: {
                    "kind"?: string,"occurred_at"?: string,"org_id"?: string,"seq"?: number,"session_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "diary_entries_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "diary_entries_org_id_session_id_workspace_id_fkey"
      columns: ["org_id","session_id","workspace_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["org_id","id","workspace_id"]
    }
                  ]
                },"drives": {
                  Row: {
                    "bandwidth_budget_kbps": number | null,"created_at": string,"created_by": string | null,"deadline_at": string,"default_test_version_id": string,"expected_candidates": number | null,"id": string,"lab_mode": boolean,"mode": Database["public"]['Enums']["drive_mode"],"name": string,"opens_at": string,"org_id": string,"reminder_offsets": (string)[],"self_reschedule_allowed": boolean,"status": Database["public"]['Enums']["drive_status"],"test_id": string,"timezone": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bandwidth_budget_kbps"?: number | null,"created_at"?: string,"created_by"?: string | null,"deadline_at": string,"default_test_version_id": string,"expected_candidates"?: number | null,"id"?: string,"lab_mode"?: boolean,"mode": Database["public"]['Enums']["drive_mode"],"name": string,"opens_at": string,"org_id": string,"reminder_offsets"?: (string)[],"self_reschedule_allowed"?: boolean,"status"?: Database["public"]['Enums']["drive_status"],"test_id": string,"timezone"?: string,"workspace_id": string
                  }
                  Update: {
                    "bandwidth_budget_kbps"?: number | null,"created_at"?: string,"created_by"?: string | null,"deadline_at"?: string,"default_test_version_id"?: string,"expected_candidates"?: number | null,"id"?: string,"lab_mode"?: boolean,"mode"?: Database["public"]['Enums']["drive_mode"],"name"?: string,"opens_at"?: string,"org_id"?: string,"reminder_offsets"?: (string)[],"self_reschedule_allowed"?: boolean,"status"?: Database["public"]['Enums']["drive_status"],"test_id"?: string,"timezone"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "drives_org_id_default_test_version_id_test_id_fkey"
      columns: ["org_id","default_test_version_id","test_id"]
isOneToOne: false
      referencedRelation: "test_versions"
      referencedColumns: ["org_id","id","test_id"]
    },{
      foreignKeyName: "drives_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "drives_org_id_test_id_workspace_id_fkey"
      columns: ["org_id","test_id","workspace_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "drives_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"extra_time_requests": {
                  Row: {
                    "candidate_id": string,"choice": string,"decided_at": string | null,"decided_by": string | null,"decided_by_kind": string | null,"decision_due_at": string | null,"drive_id": string | null,"granted_pct": number | null,"id": string,"invitation_id": string,"org_id": string,"policy_max_pct": number,"reminded_at": string | null,"requested_at": string,"requested_pct": number,"reschedule_used_at": string | null,"status": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "candidate_id": string,"choice": string,"decided_at"?: string | null,"decided_by"?: string | null,"decided_by_kind"?: string | null,"decision_due_at"?: string | null,"drive_id"?: string | null,"granted_pct"?: number | null,"id"?: string,"invitation_id": string,"org_id": string,"policy_max_pct": number,"reminded_at"?: string | null,"requested_at": string,"requested_pct": number,"reschedule_used_at"?: string | null,"status": string,"workspace_id": string
                  }
                  Update: {
                    "candidate_id"?: string,"choice"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decided_by_kind"?: string | null,"decision_due_at"?: string | null,"drive_id"?: string | null,"granted_pct"?: number | null,"id"?: string,"invitation_id"?: string,"org_id"?: string,"policy_max_pct"?: number,"reminded_at"?: string | null,"requested_at"?: string,"requested_pct"?: number,"reschedule_used_at"?: string | null,"status"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "extra_time_requests_org_id_drive_id_workspace_id_fkey"
      columns: ["org_id","drive_id","workspace_id"]
isOneToOne: false
      referencedRelation: "drives"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "extra_time_requests_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "extra_time_requests_org_id_invitation_id_workspace_id_fkey"
      columns: ["org_id","invitation_id","workspace_id"]
isOneToOne: false
      referencedRelation: "invitations"
      referencedColumns: ["org_id","id","workspace_id"]
    }
                  ]
                },"idempotency_keys": {
                  Row: {
                    "expires_at": string,"first_seen_at": string,"key": string,"org_id": string,"result_ref": string | null,"scope": string
                  }
                  ComputedFields: never
                  Insert: {
                    "expires_at": string,"first_seen_at"?: string,"key": string,"org_id": string,"result_ref"?: string | null,"scope": string
                  }
                  Update: {
                    "expires_at"?: string,"first_seen_at"?: string,"key"?: string,"org_id"?: string,"result_ref"?: string | null,"scope"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "idempotency_keys_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"import_jobs": {
                  Row: {
                    "completed_at": string | null,"created_at": string,"created_by": string | null,"error_code": string | null,"id": string,"images_ok": number,"org_id": string,"rows_error": number,"rows_ok": number,"rows_total": number,"source_kind": string,"status": string,"template_version": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "completed_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"error_code"?: string | null,"id"?: string,"images_ok"?: number,"org_id": string,"rows_error"?: number,"rows_ok"?: number,"rows_total"?: number,"source_kind": string,"status"?: string,"template_version": string,"workspace_id": string
                  }
                  Update: {
                    "completed_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"error_code"?: string | null,"id"?: string,"images_ok"?: number,"org_id"?: string,"rows_error"?: number,"rows_ok"?: number,"rows_total"?: number,"source_kind"?: string,"status"?: string,"template_version"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "import_jobs_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "import_jobs_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"import_row_errors": {
                  Row: {
                    "created_at": string,"error_code": string,"field": string,"import_job_id": string,"org_id": string,"row_no": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"error_code": string,"field": string,"import_job_id": string,"org_id": string,"row_no": number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"error_code"?: string,"field"?: string,"import_job_id"?: string,"org_id"?: string,"row_no"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "import_row_errors_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "import_row_errors_org_id_import_job_id_workspace_id_fkey"
      columns: ["org_id","import_job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "import_jobs"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "import_row_errors_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"integrity_cards": {
                  Row: {
                    "band": string,"band_rule_version_id": string,"computed_at": string,"coverage_floor_permille": number,"coverage_permille": number,"engine_version": string,"evidence_strength": number,"id": string,"integrity_result_id": string,"org_id": string,"photo_missing": boolean,"review_state": string,"rule_table_version": string,"ruleset_version_id": string,"session_id": string,"test_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "band": string,"band_rule_version_id": string,"computed_at": string,"coverage_floor_permille": number,"coverage_permille": number,"engine_version": string,"evidence_strength": number,"id"?: string,"integrity_result_id": string,"org_id": string,"photo_missing": boolean,"review_state": string,"rule_table_version": string,"ruleset_version_id": string,"session_id": string,"test_id": string,"workspace_id": string
                  }
                  Update: {
                    "band"?: string,"band_rule_version_id"?: string,"computed_at"?: string,"coverage_floor_permille"?: number,"coverage_permille"?: number,"engine_version"?: string,"evidence_strength"?: number,"id"?: string,"integrity_result_id"?: string,"org_id"?: string,"photo_missing"?: boolean,"review_state"?: string,"rule_table_version"?: string,"ruleset_version_id"?: string,"session_id"?: string,"test_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "integrity_cards_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "integrity_cards_org_id_ruleset_version_id_fkey"
      columns: ["org_id","ruleset_version_id"]
isOneToOne: false
      referencedRelation: "ruleset_versions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "integrity_cards_org_id_session_id_fkey"
      columns: ["org_id","session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "integrity_cards_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "integrity_cards_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"integrity_presets": {
                  Row: {
                    "catalog_version": string,"org_id": string,"preset_key": string,"preset_values": NonNullable<Json>,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "catalog_version": string,"org_id": string,"preset_key": string,"preset_values": NonNullable<Json>,"version": number
                  }
                  Update: {
                    "catalog_version"?: string,"org_id"?: string,"preset_key"?: string,"preset_values"?: NonNullable<Json>,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "integrity_presets_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"integrity_setting_defs": {
                  Row: {
                    "allowed_values": (string)[],"always_locked": boolean,"available_from": string,"catalog_version": string,"default_value": string,"maps_to_signals": (string)[],"org_id": string,"setting_key": string,"value_kind": string
                  }
                  ComputedFields: never
                  Insert: {
                    "allowed_values": (string)[],"always_locked": boolean,"available_from": string,"catalog_version": string,"default_value": string,"maps_to_signals"?: (string)[],"org_id": string,"setting_key": string,"value_kind": string
                  }
                  Update: {
                    "allowed_values"?: (string)[],"always_locked"?: boolean,"available_from"?: string,"catalog_version"?: string,"default_value"?: string,"maps_to_signals"?: (string)[],"org_id"?: string,"setting_key"?: string,"value_kind"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "integrity_setting_defs_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"integrity_timeline_entries": {
                  Row: {
                    "count": number,"entry_kind": string,"family": string | null,"flag_state": string | null,"id": string,"integrity_card_id": string,"observed": NonNullable<Json>,"offset_ms": number,"org_id": string,"position": number,"rule_id": string | null,"session_id": string,"signal_kind": string,"signal_seqs": (number)[],"test_id": string,"tier": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "count"?: number,"entry_kind": string,"family"?: string | null,"flag_state"?: string | null,"id"?: string,"integrity_card_id": string,"observed"?: NonNullable<Json>,"offset_ms": number,"org_id": string,"position": number,"rule_id"?: string | null,"session_id": string,"signal_kind": string,"signal_seqs"?: (number)[],"test_id": string,"tier"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "count"?: number,"entry_kind"?: string,"family"?: string | null,"flag_state"?: string | null,"id"?: string,"integrity_card_id"?: string,"observed"?: NonNullable<Json>,"offset_ms"?: number,"org_id"?: string,"position"?: number,"rule_id"?: string | null,"session_id"?: string,"signal_kind"?: string,"signal_seqs"?: (number)[],"test_id"?: string,"tier"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "integrity_timeline_entries_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "integrity_timeline_entries_org_id_integrity_card_id_sessio_fkey"
      columns: ["org_id","integrity_card_id","session_id"]
isOneToOne: false
      referencedRelation: "integrity_cards"
      referencedColumns: ["org_id","id","session_id"]
    },{
      foreignKeyName: "integrity_timeline_entries_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "integrity_timeline_entries_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"invitations": {
                  Row: {
                    "adult_confirmed_by_inviter": boolean | null,"adult_self_declared": boolean | null,"age_block_source": string | null,"candidate_id": string,"candidate_label": string,"candidate_ref_id": string | null,"channels": (string)[],"contact_email": string | null,"created_at": string,"created_by": string | null,"drive_id": string | null,"email_bidx": string | null,"expires_at": string,"id": string,"invite_resend_no": number,"language": string,"link_token_hash": string,"org_id": string,"phone_bidx": string | null,"plan_no": number,"reminders_stale": boolean,"self_reschedules_used": number,"session_grant_exp": string | null,"session_id": string | null,"shared_contact_confirmed_by": string | null,"slot_id": string | null,"started_at": string | null,"status": Database["public"]['Enums']["invitation_status"],"test_id": string,"test_version_id": string,"token_version": number,"upload_id": string | null,"upload_row_no": number | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "adult_confirmed_by_inviter"?: boolean | null,"adult_self_declared"?: boolean | null,"age_block_source"?: string | null,"candidate_id"?: string,"candidate_label": string,"candidate_ref_id"?: string | null,"channels"?: (string)[],"contact_email"?: string | null,"created_at"?: string,"created_by"?: string | null,"drive_id"?: string | null,"email_bidx"?: string | null,"expires_at": string,"id"?: string,"invite_resend_no"?: number,"language"?: string,"link_token_hash": string,"org_id": string,"phone_bidx"?: string | null,"plan_no"?: number,"reminders_stale"?: boolean,"self_reschedules_used"?: number,"session_grant_exp"?: string | null,"session_id"?: string | null,"shared_contact_confirmed_by"?: string | null,"slot_id"?: string | null,"started_at"?: string | null,"status"?: Database["public"]['Enums']["invitation_status"],"test_id": string,"test_version_id": string,"token_version"?: number,"upload_id"?: string | null,"upload_row_no"?: number | null,"workspace_id": string
                  }
                  Update: {
                    "adult_confirmed_by_inviter"?: boolean | null,"adult_self_declared"?: boolean | null,"age_block_source"?: string | null,"candidate_id"?: string,"candidate_label"?: string,"candidate_ref_id"?: string | null,"channels"?: (string)[],"contact_email"?: string | null,"created_at"?: string,"created_by"?: string | null,"drive_id"?: string | null,"email_bidx"?: string | null,"expires_at"?: string,"id"?: string,"invite_resend_no"?: number,"language"?: string,"link_token_hash"?: string,"org_id"?: string,"phone_bidx"?: string | null,"plan_no"?: number,"reminders_stale"?: boolean,"self_reschedules_used"?: number,"session_grant_exp"?: string | null,"session_id"?: string | null,"shared_contact_confirmed_by"?: string | null,"slot_id"?: string | null,"started_at"?: string | null,"status"?: Database["public"]['Enums']["invitation_status"],"test_id"?: string,"test_version_id"?: string,"token_version"?: number,"upload_id"?: string | null,"upload_row_no"?: number | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "invitations_candidate_fk"
      columns: ["org_id","candidate_ref_id","workspace_id"]
isOneToOne: false
      referencedRelation: "candidates"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "invitations_drive_fk"
      columns: ["org_id","drive_id","test_id"]
isOneToOne: false
      referencedRelation: "drives"
      referencedColumns: ["org_id","id","test_id"]
    },{
      foreignKeyName: "invitations_drive_workspace_fk"
      columns: ["org_id","drive_id","workspace_id"]
isOneToOne: false
      referencedRelation: "drives"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "invitations_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invitations_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "invitations_org_id_test_version_id_fkey"
      columns: ["org_id","test_version_id"]
isOneToOne: false
      referencedRelation: "test_versions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "invitations_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "invitations_slot_fk"
      columns: ["org_id","slot_id","drive_id"]
isOneToOne: false
      referencedRelation: "slots"
      referencedColumns: ["org_id","id","drive_id"]
    },{
      foreignKeyName: "invitations_upload_fk"
      columns: ["org_id","upload_id","drive_id"]
isOneToOne: false
      referencedRelation: "invite_uploads"
      referencedColumns: ["org_id","id","drive_id"]
    }
                  ]
                },"invite_upload_errors": {
                  Row: {
                    "created_at": string,"held": boolean,"org_id": string,"reason": string,"row_no": number,"upload_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"held"?: boolean,"org_id": string,"reason": string,"row_no": number,"upload_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"held"?: boolean,"org_id"?: string,"reason"?: string,"row_no"?: number,"upload_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "invite_upload_errors_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invite_upload_errors_org_id_upload_id_fkey"
      columns: ["org_id","upload_id"]
isOneToOne: false
      referencedRelation: "invite_uploads"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "invite_upload_errors_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"invite_uploads": {
                  Row: {
                    "completed_at": string | null,"created_at": string,"created_by": string | null,"drive_id": string,"file_sha256": string,"id": string,"org_id": string,"rows_held": number,"rows_invited": number,"rows_refused": number,"rows_total": number,"source_kind": string,"status": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "completed_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"drive_id": string,"file_sha256": string,"id"?: string,"org_id": string,"rows_held"?: number,"rows_invited"?: number,"rows_refused"?: number,"rows_total": number,"source_kind"?: string,"status"?: string,"workspace_id": string
                  }
                  Update: {
                    "completed_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"drive_id"?: string,"file_sha256"?: string,"id"?: string,"org_id"?: string,"rows_held"?: number,"rows_invited"?: number,"rows_refused"?: number,"rows_total"?: number,"source_kind"?: string,"status"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "invite_uploads_org_id_drive_id_workspace_id_fkey"
      columns: ["org_id","drive_id","workspace_id"]
isOneToOne: false
      referencedRelation: "drives"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "invite_uploads_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"item_answer_keys": {
                  Row: {
                    "created_at": string,"created_by": string | null,"format": Database["public"]['Enums']["section_format"],"item_version_id": string,"key": NonNullable<Json>,"library_sourced": boolean,"org_id": string,"test_id": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"format"?: Database["public"]['Enums']["section_format"],"item_version_id": string,"key": NonNullable<Json>,"library_sourced"?: boolean,"org_id": string,"test_id"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"format"?: Database["public"]['Enums']["section_format"],"item_version_id"?: string,"key"?: NonNullable<Json>,"library_sourced"?: boolean,"org_id"?: string,"test_id"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "item_answer_keys_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "item_answer_keys_org_id_item_version_id_format_fkey"
      columns: ["org_id","item_version_id","format"]
isOneToOne: false
      referencedRelation: "item_versions"
      referencedColumns: ["org_id","id","format"]
    },{
      foreignKeyName: "item_answer_keys_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "item_answer_keys_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"item_exposure_events": {
                  Row: {
                    "id": string,"item_id": string,"org_id": string,"served_at": string,"session_item_id": string,"source_item_id": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"item_id": string,"org_id": string,"served_at": string,"session_item_id": string,"source_item_id"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "id"?: string,"item_id"?: string,"org_id"?: string,"served_at"?: string,"session_item_id"?: string,"source_item_id"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "item_exposure_events_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "item_exposure_events_org_id_session_item_id_fkey"
      columns: ["org_id","session_item_id"]
isOneToOne: false
      referencedRelation: "session_items"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "item_exposure_events_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"item_variant_keys": {
                  Row: {
                    "created_at": string,"created_by": string | null,"item_variant_id": string,"key": NonNullable<Json>,"library_sourced": boolean,"org_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"item_variant_id": string,"key": NonNullable<Json>,"library_sourced"?: boolean,"org_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"item_variant_id"?: string,"key"?: NonNullable<Json>,"library_sourced"?: boolean,"org_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "item_variant_keys_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "item_variant_keys_org_id_item_variant_id_fkey"
      columns: ["org_id","item_variant_id"]
isOneToOne: true
      referencedRelation: "item_variants"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "item_variant_keys_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"item_variants": {
                  Row: {
                    "content_sha256": string,"difficulty": number,"id": string,"item_version_id": string,"options": NonNullable<Json>,"org_id": string,"params": NonNullable<Json>,"stem": string,"variant_no": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content_sha256": string,"difficulty": number,"id"?: string,"item_version_id": string,"options": NonNullable<Json>,"org_id": string,"params": NonNullable<Json>,"stem": string,"variant_no": number,"workspace_id": string
                  }
                  Update: {
                    "content_sha256"?: string,"difficulty"?: number,"id"?: string,"item_version_id"?: string,"options"?: NonNullable<Json>,"org_id"?: string,"params"?: NonNullable<Json>,"stem"?: string,"variant_no"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "item_variants_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "item_variants_org_id_item_version_id_workspace_id_fkey"
      columns: ["org_id","item_version_id","workspace_id"]
isOneToOne: false
      referencedRelation: "item_versions"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "item_variants_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"item_versions": {
                  Row: {
                    "ai_draft_job_id": string | null,"approved_at": string | null,"approved_by": string | null,"content_sha256": string,"created_at": string,"created_by": string | null,"difficulty": number | null,"follow_ups": Json | null,"format": Database["public"]['Enums']["section_format"],"id": string,"import_job_id": string | null,"import_row_no": number | null,"is_parameterised": boolean,"item_id": string,"key_reviewed_by": string | null,"language": string,"max_answer_seconds": number | null,"media": Json | null,"options": Json | null,"org_id": string,"origin": string,"param_spec": Json | null,"position": number | null,"prep_seconds": number | null,"reviewed_by": string | null,"rubric_version_id": string | null,"section_id": string | null,"skill_key": string | null,"source_item_version_id": string | null,"status": Database["public"]['Enums']["item_status"],"stem": string,"test_id": string | null,"test_version_id": string | null,"typing_benchmark": Json | null,"typing_passage": string | null,"typing_seconds": number | null,"version_no": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_draft_job_id"?: string | null,"approved_at"?: string | null,"approved_by"?: string | null,"content_sha256": string,"created_at"?: string,"created_by"?: string | null,"difficulty"?: number | null,"follow_ups"?: Json | null,"format": Database["public"]['Enums']["section_format"],"id"?: string,"import_job_id"?: string | null,"import_row_no"?: number | null,"is_parameterised"?: boolean,"item_id"?: string,"key_reviewed_by"?: string | null,"language"?: string,"max_answer_seconds"?: number | null,"media"?: Json | null,"options"?: Json | null,"org_id": string,"origin"?: string,"param_spec"?: Json | null,"position"?: number | null,"prep_seconds"?: number | null,"reviewed_by"?: string | null,"rubric_version_id"?: string | null,"section_id"?: string | null,"skill_key"?: string | null,"source_item_version_id"?: string | null,"status"?: Database["public"]['Enums']["item_status"],"stem": string,"test_id"?: string | null,"test_version_id"?: string | null,"typing_benchmark"?: Json | null,"typing_passage"?: string | null,"typing_seconds"?: number | null,"version_no"?: number,"workspace_id": string
                  }
                  Update: {
                    "ai_draft_job_id"?: string | null,"approved_at"?: string | null,"approved_by"?: string | null,"content_sha256"?: string,"created_at"?: string,"created_by"?: string | null,"difficulty"?: number | null,"follow_ups"?: Json | null,"format"?: Database["public"]['Enums']["section_format"],"id"?: string,"import_job_id"?: string | null,"import_row_no"?: number | null,"is_parameterised"?: boolean,"item_id"?: string,"key_reviewed_by"?: string | null,"language"?: string,"max_answer_seconds"?: number | null,"media"?: Json | null,"options"?: Json | null,"org_id"?: string,"origin"?: string,"param_spec"?: Json | null,"position"?: number | null,"prep_seconds"?: number | null,"reviewed_by"?: string | null,"rubric_version_id"?: string | null,"section_id"?: string | null,"skill_key"?: string | null,"source_item_version_id"?: string | null,"status"?: Database["public"]['Enums']["item_status"],"stem"?: string,"test_id"?: string | null,"test_version_id"?: string | null,"typing_benchmark"?: Json | null,"typing_passage"?: string | null,"typing_seconds"?: number | null,"version_no"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "item_versions_ai_draft_job_fk"
      columns: ["org_id","ai_draft_job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "ai_draft_jobs"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "item_versions_import_job_fk"
      columns: ["org_id","import_job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "import_jobs"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "item_versions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "item_versions_org_id_rubric_version_id_fkey"
      columns: ["org_id","rubric_version_id"]
isOneToOne: false
      referencedRelation: "rubric_versions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "item_versions_org_id_section_id_format_fkey"
      columns: ["org_id","section_id","format"]
isOneToOne: false
      referencedRelation: "sections"
      referencedColumns: ["org_id","id","format"]
    },{
      foreignKeyName: "item_versions_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "item_versions_org_id_test_version_id_fkey"
      columns: ["org_id","test_version_id"]
isOneToOne: false
      referencedRelation: "test_versions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "item_versions_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"items": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"created_by": string | null,"format": Database["public"]['Enums']["section_format"],"id": string,"org_id": string,"skill_key": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"format": Database["public"]['Enums']["section_format"],"id"?: string,"org_id": string,"skill_key": string,"workspace_id": string
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"format"?: Database["public"]['Enums']["section_format"],"id"?: string,"org_id"?: string,"skill_key"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "items_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "items_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"jobs": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"created_by": string | null,"id": string,"jd_sha256": string | null,"org_id": string,"role_template_version_id": string | null,"template_match_permille": number | null,"title": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"jd_sha256"?: string | null,"org_id": string,"role_template_version_id"?: string | null,"template_match_permille"?: number | null,"title": string,"workspace_id": string
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"jd_sha256"?: string | null,"org_id"?: string,"role_template_version_id"?: string | null,"template_match_permille"?: number | null,"title"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "jobs_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "jobs_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"library_copy_requests": {
                  Row: {
                    "created_at": string,"id": string,"library_item_version_ids": (string)[],"org_id": string,"requested_by": string | null,"result_item_version_ids": (string)[] | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"library_item_version_ids": (string)[],"org_id": string,"requested_by"?: string | null,"result_item_version_ids"?: (string)[] | null,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"library_item_version_ids"?: (string)[],"org_id"?: string,"requested_by"?: string | null,"result_item_version_ids"?: (string)[] | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "library_copy_requests_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "library_copy_requests_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"media_objects": {
                  Row: {
                    "blurred_on_device": boolean | null,"bytes": number,"complete": boolean | null,"created_at": string,"duration_ms": number | null,"id": string,"kind": string,"mime": string,"org_id": string,"r2_key": string,"session_id": string,"session_item_id": string | null,"sha256": string,"test_id": string,"upload_state": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "blurred_on_device"?: boolean | null,"bytes": number,"complete"?: boolean | null,"created_at"?: string,"duration_ms"?: number | null,"id"?: string,"kind": string,"mime": string,"org_id": string,"r2_key": string,"session_id": string,"session_item_id"?: string | null,"sha256": string,"test_id": string,"upload_state"?: string,"workspace_id": string
                  }
                  Update: {
                    "blurred_on_device"?: boolean | null,"bytes"?: number,"complete"?: boolean | null,"created_at"?: string,"duration_ms"?: number | null,"id"?: string,"kind"?: string,"mime"?: string,"org_id"?: string,"r2_key"?: string,"session_id"?: string,"session_item_id"?: string | null,"sha256"?: string,"test_id"?: string,"upload_state"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "media_objects_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "media_objects_org_id_session_id_fkey"
      columns: ["org_id","session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "media_objects_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "media_objects_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "media_objects_session_item_fk"
      columns: ["org_id","session_item_id","session_id"]
isOneToOne: false
      referencedRelation: "session_items"
      referencedColumns: ["org_id","id","session_id"]
    }
                  ]
                },"member_invites": {
                  Row: {
                    "created_at": string,"email_hmac": string,"id": string,"invited_by": string | null,"membership_id": string | null,"org_id": string,"roles": (Database["public"]['Enums']["org_role"])[],"status": string,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"email_hmac": string,"id"?: string,"invited_by"?: string | null,"membership_id"?: string | null,"org_id": string,"roles": (Database["public"]['Enums']["org_role"])[],"status"?: string,"workspace_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"email_hmac"?: string,"id"?: string,"invited_by"?: string | null,"membership_id"?: string | null,"org_id"?: string,"roles"?: (Database["public"]['Enums']["org_role"])[],"status"?: string,"workspace_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "member_invites_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "member_invites_org_id_membership_id_fkey"
      columns: ["org_id","membership_id"]
isOneToOne: false
      referencedRelation: "memberships"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "member_invites_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"memberships": {
                  Row: {
                    "created_at": string,"created_by": string | null,"display_name": string,"id": string,"org_id": string,"removed_at": string | null,"roles": (Database["public"]['Enums']["org_role"])[],"status": Database["public"]['Enums']["membership_status"],"team_id": string | null,"user_id": string,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"display_name": string,"id"?: string,"org_id": string,"removed_at"?: string | null,"roles": (Database["public"]['Enums']["org_role"])[],"status"?: Database["public"]['Enums']["membership_status"],"team_id"?: string | null,"user_id": string,"workspace_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"display_name"?: string,"id"?: string,"org_id"?: string,"removed_at"?: string | null,"roles"?: (Database["public"]['Enums']["org_role"])[],"status"?: Database["public"]['Enums']["membership_status"],"team_id"?: string | null,"user_id"?: string,"workspace_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "memberships_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memberships_org_id_team_id_fkey"
      columns: ["org_id","team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "memberships_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"message_events": {
                  Row: {
                    "bounce_kind": string | null,"event": string,"id": string,"occurred_at": string,"org_id": string,"outbound_message_id": string,"provider": string,"provider_event_id": string,"received_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bounce_kind"?: string | null,"event": string,"id"?: string,"occurred_at": string,"org_id": string,"outbound_message_id": string,"provider": string,"provider_event_id": string,"received_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "bounce_kind"?: string | null,"event"?: string,"id"?: string,"occurred_at"?: string,"org_id"?: string,"outbound_message_id"?: string,"provider"?: string,"provider_event_id"?: string,"received_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "message_events_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "message_events_org_id_outbound_message_id_fkey"
      columns: ["org_id","outbound_message_id"]
isOneToOne: false
      referencedRelation: "outbound_messages"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "message_events_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"message_events_unmatched": {
                  Row: {
                    "bounce_kind": string | null,"event": string,"id": string,"occurred_at": string,"org_id": string,"provider": string,"provider_event_id": string,"provider_message_id": string,"received_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bounce_kind"?: string | null,"event": string,"id"?: string,"occurred_at": string,"org_id": string,"provider": string,"provider_event_id": string,"provider_message_id": string,"received_at"?: string
                  }
                  Update: {
                    "bounce_kind"?: string | null,"event"?: string,"id"?: string,"occurred_at"?: string,"org_id"?: string,"provider"?: string,"provider_event_id"?: string,"provider_message_id"?: string,"received_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "message_events_unmatched_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"message_templates": {
                  Row: {
                    "body_sha256": string,"body_template": string,"channel": string,"created_at": string,"id": string,"language": string,"org_id": string,"provider_template_ref": string | null,"purpose": string,"subject_template": string | null,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "body_sha256": string,"body_template": string,"channel": string,"created_at"?: string,"id"?: string,"language": string,"org_id": string,"provider_template_ref"?: string | null,"purpose": string,"subject_template"?: string | null,"version": number
                  }
                  Update: {
                    "body_sha256"?: string,"body_template"?: string,"channel"?: string,"created_at"?: string,"id"?: string,"language"?: string,"org_id"?: string,"provider_template_ref"?: string | null,"purpose"?: string,"subject_template"?: string | null,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "message_templates_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"notice_versions": {
                  Row: {
                    "body_template": string,"id": string,"language": string,"notice_key": string,"org_id": string,"published_at": string,"template_sha256": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "body_template": string,"id"?: string,"language": string,"notice_key": string,"org_id": string,"published_at"?: string,"template_sha256": string,"version": number
                  }
                  Update: {
                    "body_template"?: string,"id"?: string,"language"?: string,"notice_key"?: string,"org_id"?: string,"published_at"?: string,"template_sha256"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "notice_versions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"nudges": {
                  Row: {
                    "corrected_at": string | null,"nudge_no": number,"org_id": string,"session_id": string,"shown_at": string,"signal_key": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "corrected_at"?: string | null,"nudge_no": number,"org_id": string,"session_id": string,"shown_at": string,"signal_key": string,"workspace_id": string
                  }
                  Update: {
                    "corrected_at"?: string | null,"nudge_no"?: number,"org_id"?: string,"session_id"?: string,"shown_at"?: string,"signal_key"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "nudges_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "nudges_org_id_session_id_workspace_id_fkey"
      columns: ["org_id","session_id","workspace_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["org_id","id","workspace_id"]
    }
                  ]
                },"org_integrity_locks": {
                  Row: {
                    "id": string,"locked_at": string,"locked_by": string | null,"locked_value": string,"org_id": string,"setting_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"locked_at"?: string,"locked_by"?: string | null,"locked_value": string,"org_id": string,"setting_key": string
                  }
                  Update: {
                    "id"?: string,"locked_at"?: string,"locked_by"?: string | null,"locked_value"?: string,"org_id"?: string,"setting_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_integrity_locks_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"org_keys": {
                  Row: {
                    "created_at": string,"key_version": number,"kms_key_ref": string,"org_id": string,"purpose": string,"retired_at": string | null,"wrapped_dek": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"key_version": number,"kms_key_ref": string,"org_id": string,"purpose": string,"retired_at"?: string | null,"wrapped_dek": string
                  }
                  Update: {
                    "created_at"?: string,"key_version"?: number,"kms_key_ref"?: string,"org_id"?: string,"purpose"?: string,"retired_at"?: string | null,"wrapped_dek"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_keys_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"org_policies": {
                  Row: {
                    "extra_time_auto_approve_max_pct": number,"fiduciary_legal_name": string,"grievance_contact": string | null,"org_id": string,"support_email": string | null,"support_whatsapp": string | null,"updated_at": string,"updated_by": string | null,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "extra_time_auto_approve_max_pct"?: number,"fiduciary_legal_name": string,"grievance_contact"?: string | null,"org_id": string,"support_email"?: string | null,"support_whatsapp"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number
                  }
                  Update: {
                    "extra_time_auto_approve_max_pct"?: number,"fiduciary_legal_name"?: string,"grievance_contact"?: string | null,"org_id"?: string,"support_email"?: string | null,"support_whatsapp"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_policies_org_id_fkey"
      columns: ["org_id"]
isOneToOne: true
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"org_policy_versions": {
                  Row: {
                    "created_at": string,"fiduciary_legal_name": string,"grievance_contact": string | null,"org_id": string,"support_email": string | null,"support_whatsapp": string | null,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"fiduciary_legal_name": string,"grievance_contact"?: string | null,"org_id": string,"support_email"?: string | null,"support_whatsapp"?: string | null,"version": number
                  }
                  Update: {
                    "created_at"?: string,"fiduciary_legal_name"?: string,"grievance_contact"?: string | null,"org_id"?: string,"support_email"?: string | null,"support_whatsapp"?: string | null,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_policy_versions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"orgs": {
                  Row: {
                    "created_at": string,"data_residency": Database["public"]['Enums']["data_residency"],"id": string,"kind": Database["public"]['Enums']["org_kind"],"name": string,"org_id": string,"slug": string,"status": Database["public"]['Enums']["org_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"data_residency"?: Database["public"]['Enums']["data_residency"],"id"?: string,"kind": Database["public"]['Enums']["org_kind"],"name": string,"org_id"?: never,"slug": string,"status"?: Database["public"]['Enums']["org_status"]
                  }
                  Update: {
                    "created_at"?: string,"data_residency"?: Database["public"]['Enums']["data_residency"],"id"?: string,"kind"?: Database["public"]['Enums']["org_kind"],"name"?: string,"org_id"?: never,"slug"?: string,"status"?: Database["public"]['Enums']["org_status"]
                  }
                  Relationships: [
                    
                  ]
                },"outbound_messages": {
                  Row: {
                    "attempts": number,"channel": string,"claim_id": string | null,"created_at": string,"delivered_at": string | null,"drive_id": string,"id": string,"idempotency_key": string,"invitation_id": string,"last_error_code": string | null,"org_id": string,"provider": string | null,"provider_message_id": string | null,"purpose": string,"queued_at": string | null,"reclaims": number,"scheduled_for": string,"send_claim_id": string | null,"sent_at": string | null,"status": string,"template_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"channel": string,"claim_id"?: string | null,"created_at"?: string,"delivered_at"?: string | null,"drive_id": string,"id"?: string,"idempotency_key": string,"invitation_id": string,"last_error_code"?: string | null,"org_id": string,"provider"?: string | null,"provider_message_id"?: string | null,"purpose": string,"queued_at"?: string | null,"reclaims"?: number,"scheduled_for": string,"send_claim_id"?: string | null,"sent_at"?: string | null,"status"?: string,"template_id": string,"workspace_id": string
                  }
                  Update: {
                    "attempts"?: number,"channel"?: string,"claim_id"?: string | null,"created_at"?: string,"delivered_at"?: string | null,"drive_id"?: string,"id"?: string,"idempotency_key"?: string,"invitation_id"?: string,"last_error_code"?: string | null,"org_id"?: string,"provider"?: string | null,"provider_message_id"?: string | null,"purpose"?: string,"queued_at"?: string | null,"reclaims"?: number,"scheduled_for"?: string,"send_claim_id"?: string | null,"sent_at"?: string | null,"status"?: string,"template_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outbound_messages_org_id_drive_id_workspace_id_fkey"
      columns: ["org_id","drive_id","workspace_id"]
isOneToOne: false
      referencedRelation: "drives"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "outbound_messages_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "outbound_messages_org_id_invitation_id_workspace_id_fkey"
      columns: ["org_id","invitation_id","workspace_id"]
isOneToOne: false
      referencedRelation: "invitations"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "outbound_messages_template_id_fkey"
      columns: ["template_id"]
isOneToOne: false
      referencedRelation: "message_templates"
      referencedColumns: ["id"]
    }
                  ]
                },"platform_staff": {
                  Row: {
                    "active": boolean,"capabilities": (string)[],"created_at": string,"org_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"capabilities"?: (string)[],"created_at"?: string,"org_id": string,"user_id": string
                  }
                  Update: {
                    "active"?: boolean,"capabilities"?: (string)[],"created_at"?: string,"org_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "platform_staff_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"pool_items": {
                  Row: {
                    "added_at": string,"added_by": string | null,"item_version_id": string,"org_id": string,"pool_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"added_by"?: string | null,"item_version_id": string,"org_id": string,"pool_id": string,"workspace_id": string
                  }
                  Update: {
                    "added_at"?: string,"added_by"?: string | null,"item_version_id"?: string,"org_id"?: string,"pool_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pool_items_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pool_items_org_id_item_version_id_workspace_id_fkey"
      columns: ["org_id","item_version_id","workspace_id"]
isOneToOne: false
      referencedRelation: "item_versions"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "pool_items_org_id_pool_id_workspace_id_fkey"
      columns: ["org_id","pool_id","workspace_id"]
isOneToOne: false
      referencedRelation: "pools"
      referencedColumns: ["org_id","id","workspace_id"]
    }
                  ]
                },"pools": {
                  Row: {
                    "created_at": string,"created_by": string | null,"format": Database["public"]['Enums']["section_format"],"id": string,"name": string,"org_id": string,"skill_key": string | null,"status": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"format": Database["public"]['Enums']["section_format"],"id"?: string,"name": string,"org_id": string,"skill_key"?: string | null,"status"?: string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"format"?: Database["public"]['Enums']["section_format"],"id"?: string,"name"?: string,"org_id"?: string,"skill_key"?: string | null,"status"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pools_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pools_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"quality_cards": {
                  Row: {
                    "calibrated": boolean | null,"computed_at": string,"grader_adapter_version": string,"grader_model_id": string,"id": string,"items_assessed": number | null,"items_planned": number | null,"meets_cutoff": boolean,"org_id": string,"partial": boolean | null,"quality_cutoff": number,"quality_score_id": string,"rubric_set_sha256": string,"rubric_version_ids": (string)[],"score": number,"scoring_version": string,"section_scores": NonNullable<Json>,"session_id": string,"test_id": string,"test_version_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "calibrated"?: boolean | null,"computed_at": string,"grader_adapter_version": string,"grader_model_id": string,"id"?: string,"items_assessed"?: number | null,"items_planned"?: number | null,"meets_cutoff": boolean,"org_id": string,"partial"?: boolean | null,"quality_cutoff": number,"quality_score_id": string,"rubric_set_sha256": string,"rubric_version_ids": (string)[],"score": number,"scoring_version": string,"section_scores": NonNullable<Json>,"session_id": string,"test_id": string,"test_version_id": string,"workspace_id": string
                  }
                  Update: {
                    "calibrated"?: boolean | null,"computed_at"?: string,"grader_adapter_version"?: string,"grader_model_id"?: string,"id"?: string,"items_assessed"?: number | null,"items_planned"?: number | null,"meets_cutoff"?: boolean,"org_id"?: string,"partial"?: boolean | null,"quality_cutoff"?: number,"quality_score_id"?: string,"rubric_set_sha256"?: string,"rubric_version_ids"?: (string)[],"score"?: number,"scoring_version"?: string,"section_scores"?: NonNullable<Json>,"session_id"?: string,"test_id"?: string,"test_version_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "quality_cards_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "quality_cards_org_id_session_id_fkey"
      columns: ["org_id","session_id"]
isOneToOne: true
      referencedRelation: "sessions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "quality_cards_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "quality_cards_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"quality_progress": {
                  Row: {
                    "org_id": string,"score_hundredths": number | null,"section_id": string,"session_id": string,"state": string,"test_id": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "org_id": string,"score_hundredths"?: number | null,"section_id": string,"session_id": string,"state": string,"test_id": string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "org_id"?: string,"score_hundredths"?: number | null,"section_id"?: string,"session_id"?: string,"state"?: string,"test_id"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "quality_progress_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "quality_progress_org_id_section_id_fkey"
      columns: ["org_id","section_id"]
isOneToOne: false
      referencedRelation: "sections"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "quality_progress_org_id_session_id_fkey"
      columns: ["org_id","session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "quality_progress_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "quality_progress_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"reports": {
                  Row: {
                    "created_at": string,"id": string,"integrity_card_id": string | null,"org_id": string,"quality_card_id": string | null,"session_id": string,"test_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"integrity_card_id"?: string | null,"org_id": string,"quality_card_id"?: string | null,"session_id": string,"test_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"integrity_card_id"?: string | null,"org_id"?: string,"quality_card_id"?: string | null,"session_id"?: string,"test_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reports_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reports_org_id_integrity_card_id_session_id_fkey"
      columns: ["org_id","integrity_card_id","session_id"]
isOneToOne: false
      referencedRelation: "integrity_cards"
      referencedColumns: ["org_id","id","session_id"]
    },{
      foreignKeyName: "reports_org_id_quality_card_id_session_id_fkey"
      columns: ["org_id","quality_card_id","session_id"]
isOneToOne: false
      referencedRelation: "quality_cards"
      referencedColumns: ["org_id","id","session_id"]
    },{
      foreignKeyName: "reports_org_id_session_id_fkey"
      columns: ["org_id","session_id"]
isOneToOne: true
      referencedRelation: "sessions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "reports_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "reports_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"reschedule_events": {
                  Row: {
                    "actor_kind": string,"actor_user_id": string | null,"from_slot_id": string,"id": string,"invitation_id": string,"occurred_at": string,"org_id": string,"reason_code": string,"to_slot_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_kind": string,"actor_user_id"?: string | null,"from_slot_id": string,"id"?: string,"invitation_id": string,"occurred_at"?: string,"org_id": string,"reason_code": string,"to_slot_id": string,"workspace_id": string
                  }
                  Update: {
                    "actor_kind"?: string,"actor_user_id"?: string | null,"from_slot_id"?: string,"id"?: string,"invitation_id"?: string,"occurred_at"?: string,"org_id"?: string,"reason_code"?: string,"to_slot_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reschedule_events_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reschedule_events_org_id_from_slot_id_fkey"
      columns: ["org_id","from_slot_id"]
isOneToOne: false
      referencedRelation: "slots"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "reschedule_events_org_id_invitation_id_workspace_id_fkey"
      columns: ["org_id","invitation_id","workspace_id"]
isOneToOne: false
      referencedRelation: "invitations"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "reschedule_events_org_id_to_slot_id_fkey"
      columns: ["org_id","to_slot_id"]
isOneToOne: false
      referencedRelation: "slots"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"responses": {
                  Row: {
                    "active_ms": number | null,"answer_kind": string,"answer_sha256": string,"final_choice": string | null,"final_seq": number,"final_text": string | null,"id": string,"org_id": string,"session_id": string,"session_item_id": string,"submitted_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active_ms"?: number | null,"answer_kind": string,"answer_sha256": string,"final_choice"?: string | null,"final_seq": number,"final_text"?: string | null,"id"?: string,"org_id": string,"session_id": string,"session_item_id": string,"submitted_at": string
                  }
                  Update: {
                    "active_ms"?: number | null,"answer_kind"?: string,"answer_sha256"?: string,"final_choice"?: string | null,"final_seq"?: number,"final_text"?: string | null,"id"?: string,"org_id"?: string,"session_id"?: string,"session_item_id"?: string,"submitted_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "responses_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "responses_org_id_session_id_fkey"
      columns: ["org_id","session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "responses_org_id_session_item_id_session_id_fkey"
      columns: ["org_id","session_item_id","session_id"]
isOneToOne: false
      referencedRelation: "session_items"
      referencedColumns: ["org_id","id","session_id"]
    }
                  ]
                },"role_templates": {
                  Row: {
                    "blueprint": NonNullable<Json>,"created_at": string,"created_by": string | null,"id": string,"keywords": (string)[],"name": string,"org_id": string,"preset_key": string,"published_at": string | null,"status": string,"template_key": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "blueprint": NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"id"?: string,"keywords": (string)[],"name": string,"org_id": string,"preset_key": string,"published_at"?: string | null,"status"?: string,"template_key": string,"version": number
                  }
                  Update: {
                    "blueprint"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"id"?: string,"keywords"?: (string)[],"name"?: string,"org_id"?: string,"preset_key"?: string,"published_at"?: string | null,"status"?: string,"template_key"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "role_templates_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"rubric_versions": {
                  Row: {
                    "content_sha256": string,"created_at": string,"created_by": string | null,"criteria": NonNullable<Json>,"id": string,"org_id": string,"rubric_key": string,"version_no": number
                  }
                  ComputedFields: never
                  Insert: {
                    "content_sha256": string,"created_at"?: string,"created_by"?: string | null,"criteria": NonNullable<Json>,"id"?: string,"org_id": string,"rubric_key": string,"version_no": number
                  }
                  Update: {
                    "content_sha256"?: string,"created_at"?: string,"created_by"?: string | null,"criteria"?: NonNullable<Json>,"id"?: string,"org_id"?: string,"rubric_key"?: string,"version_no"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "rubric_versions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"ruleset_versions": {
                  Row: {
                    "band_rule_version_id": string | null,"catalog_version": string | null,"content_sha256": string | null,"id": string,"integrity_bundle": string | null,"org_id": string,"preset_key": string | null,"preset_version": number | null,"published_at": string | null,"settings": Json | null,"signal_settings": NonNullable<Json>,"test_id": string,"version_no": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "band_rule_version_id"?: string | null,"catalog_version"?: string | null,"content_sha256"?: string | null,"id"?: string,"integrity_bundle"?: string | null,"org_id": string,"preset_key"?: string | null,"preset_version"?: number | null,"published_at"?: string | null,"settings"?: Json | null,"signal_settings": NonNullable<Json>,"test_id": string,"version_no": number,"workspace_id": string
                  }
                  Update: {
                    "band_rule_version_id"?: string | null,"catalog_version"?: string | null,"content_sha256"?: string | null,"id"?: string,"integrity_bundle"?: string | null,"org_id"?: string,"preset_key"?: string | null,"preset_version"?: number | null,"published_at"?: string | null,"settings"?: Json | null,"signal_settings"?: NonNullable<Json>,"test_id"?: string,"version_no"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ruleset_versions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ruleset_versions_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "ruleset_versions_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"section_pool_snapshot": {
                  Row: {
                    "exposure_at_publish": number,"item_version_id": string,"org_id": string,"section_id": string,"test_id": string,"test_version_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "exposure_at_publish": number,"item_version_id": string,"org_id": string,"section_id": string,"test_id": string,"test_version_id": string,"workspace_id": string
                  }
                  Update: {
                    "exposure_at_publish"?: number,"item_version_id"?: string,"org_id"?: string,"section_id"?: string,"test_id"?: string,"test_version_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "section_pool_snapshot_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "section_pool_snapshot_org_id_item_version_id_fkey"
      columns: ["org_id","item_version_id"]
isOneToOne: false
      referencedRelation: "item_versions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "section_pool_snapshot_org_id_section_id_fkey"
      columns: ["org_id","section_id"]
isOneToOne: false
      referencedRelation: "sections"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "section_pool_snapshot_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "section_pool_snapshot_org_id_test_version_id_fkey"
      columns: ["org_id","test_version_id"]
isOneToOne: false
      referencedRelation: "test_versions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "section_pool_snapshot_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"sections": {
                  Row: {
                    "blueprint": Json | null,"created_at": string,"draw_count": number | null,"format": Database["public"]['Enums']["section_format"],"id": string,"name": string,"navigation": string | null,"org_id": string,"paste_rule": string | null,"pool_id": string | null,"position": number,"shuffle_items": boolean,"shuffle_options": boolean,"test_id": string,"test_version_id": string,"time_limit_seconds": number | null,"weight": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "blueprint"?: Json | null,"created_at"?: string,"draw_count"?: number | null,"format": Database["public"]['Enums']["section_format"],"id"?: string,"name": string,"navigation"?: string | null,"org_id": string,"paste_rule"?: string | null,"pool_id"?: string | null,"position": number,"shuffle_items"?: boolean,"shuffle_options"?: boolean,"test_id": string,"test_version_id": string,"time_limit_seconds"?: number | null,"weight": number,"workspace_id": string
                  }
                  Update: {
                    "blueprint"?: Json | null,"created_at"?: string,"draw_count"?: number | null,"format"?: Database["public"]['Enums']["section_format"],"id"?: string,"name"?: string,"navigation"?: string | null,"org_id"?: string,"paste_rule"?: string | null,"pool_id"?: string | null,"position"?: number,"shuffle_items"?: boolean,"shuffle_options"?: boolean,"test_id"?: string,"test_version_id"?: string,"time_limit_seconds"?: number | null,"weight"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sections_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sections_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "sections_org_id_test_version_id_fkey"
      columns: ["org_id","test_version_id"]
isOneToOne: false
      referencedRelation: "test_versions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "sections_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "sections_pool_fk"
      columns: ["org_id","pool_id","workspace_id"]
isOneToOne: false
      referencedRelation: "pools"
      referencedColumns: ["org_id","id","workspace_id"]
    }
                  ]
                },"session_disconnects": {
                  Row: {
                    "created_at": string,"credited": boolean,"ended_at": string,"ended_by": string,"label": string,"org_id": string,"seconds": number,"seq": number,"session_id": string,"started_at": string,"test_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"credited": boolean,"ended_at": string,"ended_by": string,"label"?: string,"org_id": string,"seconds": number,"seq": number,"session_id": string,"started_at": string,"test_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"credited"?: boolean,"ended_at"?: string,"ended_by"?: string,"label"?: string,"org_id"?: string,"seconds"?: number,"seq"?: number,"session_id"?: string,"started_at"?: string,"test_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "session_disconnects_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "session_disconnects_org_id_session_id_workspace_id_fkey"
      columns: ["org_id","session_id","workspace_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "session_disconnects_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"session_facts": {
                  Row: {
                    "created_at": string,"id": string,"kind": string,"ordinal": number,"org_id": string,"session_id": string,"session_position": number | null,"source_version": string,"value": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"kind": string,"ordinal"?: never,"org_id": string,"session_id": string,"session_position"?: number | null,"source_version": string,"value": number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"kind"?: string,"ordinal"?: never,"org_id"?: string,"session_id"?: string,"session_position"?: number | null,"source_version"?: string,"value"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "session_facts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "session_facts_org_id_session_id_workspace_id_fkey"
      columns: ["org_id","session_id","workspace_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["org_id","id","workspace_id"]
    }
                  ]
                },"session_items": {
                  Row: {
                    "assessable": boolean | null,"attempt": number,"draw_seed_sha256": string | null,"id": string,"item_variant_id": string | null,"item_version_id": string,"nonce_sha256": string | null,"option_order": Json | null,"org_id": string,"position": number,"retake_of": string | null,"retake_reason": string | null,"section_id": string,"served_at": string | null,"session_id": string,"test_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assessable"?: boolean | null,"attempt"?: number,"draw_seed_sha256"?: string | null,"id"?: string,"item_variant_id"?: string | null,"item_version_id": string,"nonce_sha256"?: string | null,"option_order"?: Json | null,"org_id": string,"position": number,"retake_of"?: string | null,"retake_reason"?: string | null,"section_id": string,"served_at"?: string | null,"session_id": string,"test_id": string,"workspace_id": string
                  }
                  Update: {
                    "assessable"?: boolean | null,"attempt"?: number,"draw_seed_sha256"?: string | null,"id"?: string,"item_variant_id"?: string | null,"item_version_id"?: string,"nonce_sha256"?: string | null,"option_order"?: Json | null,"org_id"?: string,"position"?: number,"retake_of"?: string | null,"retake_reason"?: string | null,"section_id"?: string,"served_at"?: string | null,"session_id"?: string,"test_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "session_items_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "session_items_org_id_item_version_id_fkey"
      columns: ["org_id","item_version_id"]
isOneToOne: false
      referencedRelation: "item_versions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "session_items_org_id_section_id_fkey"
      columns: ["org_id","section_id"]
isOneToOne: false
      referencedRelation: "sections"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "session_items_org_id_session_id_fkey"
      columns: ["org_id","session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "session_items_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "session_items_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "session_items_retake_of_fk"
      columns: ["org_id","retake_of","session_id"]
isOneToOne: false
      referencedRelation: "session_items"
      referencedColumns: ["org_id","id","session_id"]
    },{
      foreignKeyName: "session_items_variant_fk"
      columns: ["org_id","item_variant_id","item_version_id"]
isOneToOne: false
      referencedRelation: "item_variants"
      referencedColumns: ["org_id","id","item_version_id"]
    }
                  ]
                },"sessions": {
                  Row: {
                    "accommodation_applied": boolean,"adult_confirmed_at_start": boolean,"chain_head": string | null,"chain_length": number,"clock_regressions": number,"connectivity_policy": string,"consent_id": string,"created_at": string,"credited_resumes": number,"credited_seconds": number,"device_policy": string | null,"device_tier": number | null,"extra_time_seconds": number,"id": string,"input_method": string | null,"invitation_id": string,"last_event_seq": number,"mirror_seq": number,"monitoring_level": string | null,"nonce_mismatches": number,"org_id": string,"outage_count": number,"outage_seconds_total": number,"outages_near_threshold": number,"paused_edit_refusals": number,"probe_answered": boolean | null,"receipt_ref": string,"relogin_count": number,"report_release_due_at": string | null,"ruleset_version_id": string,"server_deadline_at": string,"started_at": string,"state": string,"stream_count": number,"submit_kind": string | null,"submitted_at": string | null,"suspended_at": string | null,"test_id": string,"test_version_id": string,"withdrawn_at": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accommodation_applied"?: boolean,"adult_confirmed_at_start": boolean,"chain_head"?: string | null,"chain_length"?: number,"clock_regressions"?: number,"connectivity_policy"?: string,"consent_id": string,"created_at"?: string,"credited_resumes"?: number,"credited_seconds"?: number,"device_policy"?: string | null,"device_tier"?: number | null,"extra_time_seconds"?: number,"id": string,"input_method"?: string | null,"invitation_id": string,"last_event_seq"?: number,"mirror_seq": number,"monitoring_level"?: string | null,"nonce_mismatches"?: number,"org_id": string,"outage_count"?: number,"outage_seconds_total"?: number,"outages_near_threshold"?: number,"paused_edit_refusals"?: number,"probe_answered"?: boolean | null,"receipt_ref": string,"relogin_count"?: number,"report_release_due_at"?: string | null,"ruleset_version_id": string,"server_deadline_at": string,"started_at": string,"state": string,"stream_count"?: number,"submit_kind"?: string | null,"submitted_at"?: string | null,"suspended_at"?: string | null,"test_id": string,"test_version_id": string,"withdrawn_at"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "accommodation_applied"?: boolean,"adult_confirmed_at_start"?: boolean,"chain_head"?: string | null,"chain_length"?: number,"clock_regressions"?: number,"connectivity_policy"?: string,"consent_id"?: string,"created_at"?: string,"credited_resumes"?: number,"credited_seconds"?: number,"device_policy"?: string | null,"device_tier"?: number | null,"extra_time_seconds"?: number,"id"?: string,"input_method"?: string | null,"invitation_id"?: string,"last_event_seq"?: number,"mirror_seq"?: number,"monitoring_level"?: string | null,"nonce_mismatches"?: number,"org_id"?: string,"outage_count"?: number,"outage_seconds_total"?: number,"outages_near_threshold"?: number,"paused_edit_refusals"?: number,"probe_answered"?: boolean | null,"receipt_ref"?: string,"relogin_count"?: number,"report_release_due_at"?: string | null,"ruleset_version_id"?: string,"server_deadline_at"?: string,"started_at"?: string,"state"?: string,"stream_count"?: number,"submit_kind"?: string | null,"submitted_at"?: string | null,"suspended_at"?: string | null,"test_id"?: string,"test_version_id"?: string,"withdrawn_at"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sessions_org_id_consent_id_invitation_id_ruleset_version_i_fkey"
      columns: ["org_id","consent_id","invitation_id","ruleset_version_id"]
isOneToOne: false
      referencedRelation: "consents"
      referencedColumns: ["org_id","id","invitation_id","ruleset_version_id"]
    },{
      foreignKeyName: "sessions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sessions_org_id_invitation_id_id_fkey"
      columns: ["org_id","invitation_id","id"]
isOneToOne: false
      referencedRelation: "invitations"
      referencedColumns: ["org_id","id","session_id"]
    },{
      foreignKeyName: "sessions_org_id_invitation_id_test_version_id_fkey"
      columns: ["org_id","invitation_id","test_version_id"]
isOneToOne: false
      referencedRelation: "invitations"
      referencedColumns: ["org_id","id","test_version_id"]
    },{
      foreignKeyName: "sessions_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "sessions_org_id_test_version_id_ruleset_version_id_fkey"
      columns: ["org_id","test_version_id","ruleset_version_id"]
isOneToOne: false
      referencedRelation: "test_versions"
      referencedColumns: ["org_id","id","ruleset_version_id"]
    },{
      foreignKeyName: "sessions_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"skill_taxonomy": {
                  Row: {
                    "format_hint": Database["public"]['Enums']["section_format"] | null,"id": string,"label": string,"org_id": string,"retired_at": string | null,"skill_key": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "format_hint"?: Database["public"]['Enums']["section_format"] | null,"id"?: string,"label": string,"org_id": string,"retired_at"?: string | null,"skill_key": string,"version"?: number
                  }
                  Update: {
                    "format_hint"?: Database["public"]['Enums']["section_format"] | null,"id"?: string,"label"?: string,"org_id"?: string,"retired_at"?: string | null,"skill_key"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "skill_taxonomy_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"slots": {
                  Row: {
                    "booked": number,"capacity": number,"created_at": string,"drive_id": string,"id": string,"lobby_opens_minutes": number,"org_id": string,"start_window_minutes": number,"starts_at": string,"status": string,"test_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "booked"?: number,"capacity": number,"created_at"?: string,"drive_id": string,"id"?: string,"lobby_opens_minutes"?: number,"org_id": string,"start_window_minutes"?: number,"starts_at": string,"status"?: string,"test_id": string,"workspace_id": string
                  }
                  Update: {
                    "booked"?: number,"capacity"?: number,"created_at"?: string,"drive_id"?: string,"id"?: string,"lobby_opens_minutes"?: number,"org_id"?: string,"start_window_minutes"?: number,"starts_at"?: string,"status"?: string,"test_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "slots_org_id_drive_id_workspace_id_fkey"
      columns: ["org_id","drive_id","workspace_id"]
isOneToOne: false
      referencedRelation: "drives"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "slots_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "slots_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"speaking_cards": {
                  Row: {
                    "coherence": number,"computed_at": string,"fluency": number,"grammar": number,"level": string,"org_id": string,"range_of_words": number,"session_id": string,"speaking_level_id": string,"speech_ms": number,"test_id": string,"version": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "coherence": number,"computed_at": string,"fluency": number,"grammar": number,"level": string,"org_id": string,"range_of_words": number,"session_id": string,"speaking_level_id": string,"speech_ms": number,"test_id": string,"version": string,"workspace_id": string
                  }
                  Update: {
                    "coherence"?: number,"computed_at"?: string,"fluency"?: number,"grammar"?: number,"level"?: string,"org_id"?: string,"range_of_words"?: number,"session_id"?: string,"speaking_level_id"?: string,"speech_ms"?: number,"test_id"?: string,"version"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "speaking_cards_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "speaking_cards_org_id_session_id_fkey"
      columns: ["org_id","session_id"]
isOneToOne: true
      referencedRelation: "sessions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "speaking_cards_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "speaking_cards_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"staff_access_grants": {
                  Row: {
                    "approved_by": string,"expires_at": string,"granted_at": string,"id": string,"org_id": string,"revoked_at": string | null,"revoked_by": string | null,"scope": Database["public"]['Enums']["staff_grant_scope"],"staff_user_id": string,"ticket_ref": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_by": string,"expires_at": string,"granted_at"?: string,"id"?: string,"org_id": string,"revoked_at"?: string | null,"revoked_by"?: string | null,"scope"?: Database["public"]['Enums']["staff_grant_scope"],"staff_user_id": string,"ticket_ref": string
                  }
                  Update: {
                    "approved_by"?: string,"expires_at"?: string,"granted_at"?: string,"id"?: string,"org_id"?: string,"revoked_at"?: string | null,"revoked_by"?: string | null,"scope"?: Database["public"]['Enums']["staff_grant_scope"],"staff_user_id"?: string,"ticket_ref"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "staff_access_grants_approved_by_fkey"
      columns: ["approved_by"]
isOneToOne: false
      referencedRelation: "platform_staff"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "staff_access_grants_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "staff_access_grants_staff_user_id_fkey"
      columns: ["staff_user_id"]
isOneToOne: false
      referencedRelation: "platform_staff"
      referencedColumns: ["user_id"]
    }
                  ]
                },"teams": {
                  Row: {
                    "created_at": string,"id": string,"name": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name": string,"org_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "teams_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"test_versions": {
                  Row: {
                    "content_sha256": string | null,"created_at": string,"created_by": string | null,"has_org_rubric": boolean | null,"id": string,"min_pool_ratio": number | null,"notice_version_id": string | null,"org_id": string,"package_version": number,"published_at": string | null,"published_by": string | null,"quality_cutoff": number,"role_template_version_id": string | null,"ruleset_version_id": string | null,"scoring_version": string | null,"snapshot_digest": string | null,"status": Database["public"]['Enums']["test_version_status"],"test_id": string,"total_time_seconds": number,"version_no": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content_sha256"?: string | null,"created_at"?: string,"created_by"?: string | null,"has_org_rubric"?: boolean | null,"id"?: string,"min_pool_ratio"?: number | null,"notice_version_id"?: string | null,"org_id": string,"package_version"?: number,"published_at"?: string | null,"published_by"?: string | null,"quality_cutoff": number,"role_template_version_id"?: string | null,"ruleset_version_id"?: string | null,"scoring_version"?: string | null,"snapshot_digest"?: string | null,"status"?: Database["public"]['Enums']["test_version_status"],"test_id": string,"total_time_seconds": number,"version_no": number,"workspace_id": string
                  }
                  Update: {
                    "content_sha256"?: string | null,"created_at"?: string,"created_by"?: string | null,"has_org_rubric"?: boolean | null,"id"?: string,"min_pool_ratio"?: number | null,"notice_version_id"?: string | null,"org_id"?: string,"package_version"?: number,"published_at"?: string | null,"published_by"?: string | null,"quality_cutoff"?: number,"role_template_version_id"?: string | null,"ruleset_version_id"?: string | null,"scoring_version"?: string | null,"snapshot_digest"?: string | null,"status"?: Database["public"]['Enums']["test_version_status"],"test_id"?: string,"total_time_seconds"?: number,"version_no"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "test_versions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "test_versions_org_id_notice_version_id_fkey"
      columns: ["org_id","notice_version_id"]
isOneToOne: false
      referencedRelation: "notice_versions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "test_versions_org_id_ruleset_version_id_fkey"
      columns: ["org_id","ruleset_version_id"]
isOneToOne: false
      referencedRelation: "ruleset_versions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "test_versions_org_id_test_id_fkey"
      columns: ["org_id","test_id"]
isOneToOne: false
      referencedRelation: "tests"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "test_versions_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"tests": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"created_by": string | null,"id": string,"invitation_seq": number,"job_id": string | null,"name": string,"org_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"invitation_seq"?: number,"job_id"?: string | null,"name": string,"org_id": string,"workspace_id": string
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"invitation_seq"?: number,"job_id"?: string | null,"name"?: string,"org_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tests_job_fk"
      columns: ["org_id","job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["org_id","id","workspace_id"]
    },{
      foreignKeyName: "tests_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tests_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"withdrawal_requests": {
                  Row: {
                    "candidate_id": string,"id": string,"invitation_id": string,"org_id": string,"requested_at": string,"session_id": string | null,"stage": string,"status": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "candidate_id": string,"id"?: string,"invitation_id": string,"org_id": string,"requested_at": string,"session_id"?: string | null,"stage": string,"status"?: string,"workspace_id": string
                  }
                  Update: {
                    "candidate_id"?: string,"id"?: string,"invitation_id"?: string,"org_id"?: string,"requested_at"?: string,"session_id"?: string | null,"stage"?: string,"status"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "withdrawal_requests_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "withdrawal_requests_org_id_invitation_id_session_id_fkey"
      columns: ["org_id","invitation_id","session_id"]
isOneToOne: false
      referencedRelation: "invitations"
      referencedColumns: ["org_id","id","session_id"]
    },{
      foreignKeyName: "withdrawal_requests_org_id_invitation_id_workspace_id_fkey"
      columns: ["org_id","invitation_id","workspace_id"]
isOneToOne: false
      referencedRelation: "invitations"
      referencedColumns: ["org_id","id","workspace_id"]
    }
                  ]
                },"workspaces": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"id": string,"is_default": boolean,"kind": Database["public"]['Enums']["workspace_kind"],"name": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"id"?: string,"is_default"?: boolean,"kind"?: Database["public"]['Enums']["workspace_kind"],"name": string,"org_id": string
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"id"?: string,"is_default"?: boolean,"kind"?: Database["public"]['Enums']["workspace_kind"],"name"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspaces_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "v_item_bank_quant_share": {
                  Row: {
                    "org_id": string | null,"quant_items_approved": number | null,"quant_items_parameterised": number | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "item_versions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "item_versions_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"v_item_exposure": {
                  Row: {
                    "item_id": string | null,"org_id": string | null,"served_count": number | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "item_exposure_events_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "item_exposure_events_org_id_workspace_id_fkey"
      columns: ["org_id","workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"v_pool_item_counts": {
                  Row: {
                    "approved_count": number | null,"item_count": number | null,"org_id": string | null,"pool_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "pool_items_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pool_items_org_id_pool_id_workspace_id_fkey"
      columns: ["org_id","pool_id","workspace_id"]
isOneToOne: false
      referencedRelation: "pools"
      referencedColumns: ["org_id","id","workspace_id"]
    }
                  ]
                }
          }
          Functions: {
            "create_test_from_template":
{ Args: { "p_org": string,"p_payload": Json }; Returns: Json
                           },
"import_item_batch":
{ Args: { "p_job": string,"p_rows": Json }; Returns: Json
                           },
"ingest_invite_batch":
{ Args: { "p_rows": Json,"p_upload": string }; Returns: Json
                           },
"publish_source_v2":
{ Args: { "p_frozen": boolean,"p_org_id": string,"p_test_version_id": string }; Returns: Json
                           },
"reschedule_invitation":
{ Args: { "p_invitation": string,"p_to_slot": string }; Returns: string
                           },
"results_page":
{ Args: { "p_after": Json,"p_limit": number,"p_test": string }; Returns: {
              "candidate_label": string,"meets_cutoff": boolean,"report_id": string,"score": number,"submitted_at": string
            }[]
                           },
"save_bank_draft":
{ Args: { "p_org": string,"p_payload": Json }; Returns: string
                           },
"save_item_variants":
{ Args: { "p_item_version": string,"p_variants": Json }; Returns: number
                           },
"save_test_draft":
{ Args: { "p_payload": Json,"p_test_version": string }; Returns: Json
                           }
          }
          Enums: {
            "actor_kind": "org_user"|"candidate"|"staff"|"system","data_residency": "r2_apac"|"s3_mumbai","drive_mode": "open_window"|"scheduled","drive_status": "draft"|"scheduled"|"closed"|"cancelled","invitation_status": "created"|"sent"|"otp_verified"|"started"|"submitted"|"expired"|"revoked"|"blocked_age"|"withdrawn","item_status": "draft"|"in_review"|"approved"|"not_approved"|"retired","membership_status": "invited"|"active"|"suspended"|"removed","org_kind": "customer"|"trace_library"|"trace_internal","org_role": "org_owner"|"admin"|"recruiter"|"reviewer"|"hiring_manager","org_status": "active"|"suspended","section_format": "written"|"mcq"|"voice"|"typing","staff_grant_scope": "support_read","test_version_status": "draft"|"published"|"retired","workspace_kind": "default"|"client"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "actor_kind": ["org_user", "candidate", "staff", "system"],"data_residency": ["r2_apac", "s3_mumbai"],"drive_mode": ["open_window", "scheduled"],"drive_status": ["draft", "scheduled", "closed", "cancelled"],"invitation_status": ["created", "sent", "otp_verified", "started", "submitted", "expired", "revoked", "blocked_age", "withdrawn"],"item_status": ["draft", "in_review", "approved", "not_approved", "retired"],"membership_status": ["invited", "active", "suspended", "removed"],"org_kind": ["customer", "trace_library", "trace_internal"],"org_role": ["org_owner", "admin", "recruiter", "reviewer", "hiring_manager"],"org_status": ["active", "suspended"],"section_format": ["written", "mcq", "voice", "typing"],"staff_grant_scope": ["support_read"],"test_version_status": ["draft", "published", "retired"],"workspace_kind": ["default", "client"]
          }
        }
} as const
