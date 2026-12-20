/**
 * Shared continuity issue types and severity helpers extracted from continuityAuditor.ts.
 * Re-exported from continuityAuditor.ts for full backwards compatibility.
 */

export interface ContinuityIssueRecord {
  sceneIndex: number;
  beatIndex: number;
  severity?: 'error' | 'warning';
  code:
    | 'missing_prop_setup'
    | 'placeholder_wording'
    | 'curved_prop_shape'
    | 'ungrounded_state_change'
    | 'effect_level_exceeded'
    | 'broken_lock_or_sentence'
    | 'style_tag_count'
    | 'color_script_conflict'
    | 'wrong_view_lock'
    | 'missing_location'
    | 'whereabouts_mismatch'
    | 'missing_verb_payoff'
    | 'abstract_unapproved_prop'
    | 'palette_out_of_bounds'
    | 'invalid_label_or_style'
    | 'subsecond_nonclause_beat'
    | 'body_too_short'
    | 'details_too_long'
    | 'pose_or_verb_in_lock'
    | 'missing_signature_feature'
    | 'wrong_entity_detail_lock'
    | 'state_variant_mismatch'
    | 'missing_persistent_state'
    | 'missing_cause_or_agent'
    | 'unapproved_invented_prop'
    | 'missing_quantity_proxy'
    | 'camel_case_leak'
    | 'interior_of_phrase'
    | 'repeated_sentence'
    | 'wrong_location_preposition'
    | 'overcast_light_conflict'
    | 'organ_lock_on_hand_crop'
    | 'lighting_in_location_lock'
    | 'missing_reveal_subject'
    | 'ungrounded_beam_on'
    | 'unlisted_fixed_element'
    | 'repetitive_action_stage'
    | 'missing_sensory_carrier'
    | 'repeated_placement'
    | 'placement_cap_exceeded'
    | 'short_tail_sentence'
    | 'restated_final_clause'
    | 'premature_object_status'
    | 'missing_destination_setup'
    | 'split_object_lag'
    | 'missing_sheet_specific'
    | 'sound_word_in_prompt'
    | 'era_anachronism'
    | 'missing_payoff_image'
    | 'missing_moment_inset'
    | 'missing_key_object'
    | 'inconsistent_prop_lock'
    | 'out_of_place_mismatch'
    | 'missing_theme_motif'
    | 'consecutive_duplicate_state'
    | 'missing_visual_proxy'
    | 'lean_mismatch'
    | 'duplicate_location'
    | 'scene_lighting_flip'
    | 'material_contradiction'
    | 'mental_state_in_prompt'
    | 'hero_object_missing_or_transferred'
    | 'standing_prop_clause'
    | 'reveal_sequence_error'
    | 'duplicate_action_run'
    | 'generic_alternate_life'
    | 'missing_motion_cue'
    | 'banned_style_vocabulary'
    | 'duplicate_light_word'
    | 'broken_field_order'
    | 'unintroduced_interaction'
    | 'chronological_order_error'
    | 'repeated_composition'
    | 'cast_trait_contradiction'
    | 'ungrounded_gag_prop'
    | 'repeated_lighting_phrase'
    | 'missing_year_stamp'
    | 'cutoff_fragment'
    | 'text_or_argument_leak'
    | 'state_ledger_violation';
  message: string;
}

export const ADVISORY_WARNING_ISSUE_CODES = new Set<ContinuityIssueRecord['code']>([
  'repeated_composition',
  'repeated_placement',
  'placement_cap_exceeded',
  'details_too_long',
  'subsecond_nonclause_beat',
  'restated_final_clause',
  'duplicate_light_word',
  'repeated_lighting_phrase',
  'duplicate_action_run',
]);

export function isErrorSeverityIssue(issue: ContinuityIssueRecord): boolean {
  return (issue.severity ?? (ADVISORY_WARNING_ISSUE_CODES.has(issue.code) ? 'warning' : 'error')) === 'error';
}
