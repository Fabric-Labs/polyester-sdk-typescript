/**
 * Maximum child orders one leg of an OCO may place. When a leg's fourth order ends and quantity
 * is still left, that leg ends failed with reason `leg_child_limit` while the other leg keeps
 * protecting the rest. A fire refused by the exchange placed no order and does not count.
 */
export const OCO_LEG_MAX_CHILD_ORDERS = 4;
