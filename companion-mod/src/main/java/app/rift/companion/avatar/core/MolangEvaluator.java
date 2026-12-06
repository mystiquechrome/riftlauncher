package app.rift.companion.avatar.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Safe, cycle-free recursive-descent Molang parser and compiler (Pure Java).
 * <p>
 * Expressions are compiled once at model load time into lightweight functional AST nodes
 * ({@link Expr}) so per-frame animation evaluation allocates zero strings or objects.
 * <p>
 * Supports:
 * - Numeric literals, {@code true}, {@code false}, {@code math.pi}
 * - Arithmetic: {@code + - * / %}, unary {@code - ! +}
 * - Comparisons & logic: {@code == != < <= > >= && ||}
 * - Ternary: {@code cond ? a : b}
 * - {@code math.*} functions (Blockbench/Bedrock convention: {@code sin/cos/tan} take DEGREES!)
 * - {@code query.*} / {@code q.*} variables mapped from {@link PlayerSnapshot} + {@code animTime}
 */
public final class MolangEvaluator {
    private static final int MAX_EXPR_LENGTH = 512;
    private static final int MAX_DEPTH = 32;
    private static final double DEG_TO_RAD = Math.PI / 180.0;
    private static final double RAD_TO_DEG = 180.0 / Math.PI;

    @FunctionalInterface
    public interface Expr {
        float eval(EvalContext ctx);
    }

    public static final class EvalContext {
        public double animTime;
        public PlayerSnapshot snapshot;

        public EvalContext(double animTime, PlayerSnapshot snapshot) {
            this.animTime = animTime;
            this.snapshot = snapshot;
        }
    }

    public static final Expr ZERO = ctx -> 0.0F;
    public static final Expr ONE = ctx -> 1.0F;

    private MolangEvaluator() {}

    public static Expr constant(float value) {
        if (value == 0.0F) return ZERO;
        if (value == 1.0F) return ONE;
        return ctx -> value;
    }

    /**
     * Compiles a Molang expression string into an {@link Expr}.
     * On malformed input or exceeding complexity limits, returns {@code fallback} safely.
     */
    public static Expr compile(String source, float fallback) {
        if (source == null) return constant(fallback);
        String trimmed = source.trim();
        if (trimmed.isEmpty()) return constant(fallback);
        if (trimmed.length() > MAX_EXPR_LENGTH) return constant(fallback);

        // Fast path for plain numeric literals (95% of keyframes)
        try {
            float num = Float.parseFloat(trimmed);
            if (Float.isFinite(num)) return constant(num);
        } catch (NumberFormatException ignored) {
        }

        try {
            Parser parser = new Parser(trimmed);
            Expr expr = parser.parseExpression(0);
            if (parser.pos < parser.len) {
                // Allow optional trailing semicolon in multi-statement expressions (take last or first)
                while (parser.pos < parser.len && (parser.peek() == ';' || Character.isWhitespace(parser.peek()))) {
                    parser.pos++;
                }
            }
            return expr != null ? expr : constant(fallback);
        } catch (Throwable ignored) {
            return constant(fallback);
        }
    }

    private static final class Parser {
        final String s;
        final int len;
        int pos = 0;

        Parser(String s) {
            this.s = s;
            this.len = s.length();
        }

        void skipWs() {
            while (pos < len && Character.isWhitespace(s.charAt(pos))) pos++;
        }

        char peek() {
            skipWs();
            return pos < len ? s.charAt(pos) : '\0';
        }

        boolean match(String tok) {
            skipWs();
            if (pos + tok.length() <= len && s.regionMatches(pos, tok, 0, tok.length())) {
                pos += tok.length();
                return true;
            }
            return false;
        }

        Expr parseExpression(int depth) {
            if (depth > MAX_DEPTH) throw new IllegalArgumentException("Molang depth exceeded");
            return parseTernary(depth + 1);
        }

        Expr parseTernary(int depth) {
            Expr cond = parseOr(depth + 1);
            if (peek() == '?') {
                pos++;
                Expr whenTrue = parseExpression(depth + 1);
                if (peek() == ':') {
                    pos++;
                    Expr whenFalse = parseExpression(depth + 1);
                    return ctx -> cond.eval(ctx) != 0.0F ? whenTrue.eval(ctx) : whenFalse.eval(ctx);
                }
                return ctx -> cond.eval(ctx) != 0.0F ? whenTrue.eval(ctx) : 0.0F;
            }
            return cond;
        }

        Expr parseOr(int depth) {
            Expr left = parseAnd(depth + 1);
            while (match("||")) {
                Expr lhs = left;
                Expr rhs = parseAnd(depth + 1);
                left = ctx -> (lhs.eval(ctx) != 0.0F || rhs.eval(ctx) != 0.0F) ? 1.0F : 0.0F;
            }
            return left;
        }

        Expr parseAnd(int depth) {
            Expr left = parseEquality(depth + 1);
            while (match("&&")) {
                Expr lhs = left;
                Expr rhs = parseEquality(depth + 1);
                left = ctx -> (lhs.eval(ctx) != 0.0F && rhs.eval(ctx) != 0.0F) ? 1.0F : 0.0F;
            }
            return left;
        }

        Expr parseEquality(int depth) {
            Expr left = parseComparison(depth + 1);
            while (true) {
                if (match("==")) {
                    Expr lhs = left;
                    Expr rhs = parseComparison(depth + 1);
                    left = ctx -> Math.abs(lhs.eval(ctx) - rhs.eval(ctx)) < 1e-5F ? 1.0F : 0.0F;
                } else if (match("!=")) {
                    Expr lhs = left;
                    Expr rhs = parseComparison(depth + 1);
                    left = ctx -> Math.abs(lhs.eval(ctx) - rhs.eval(ctx)) >= 1e-5F ? 1.0F : 0.0F;
                } else {
                    break;
                }
            }
            return left;
        }

        Expr parseComparison(int depth) {
            Expr left = parseAdditive(depth + 1);
            while (true) {
                if (match("<=")) {
                    Expr lhs = left;
                    Expr rhs = parseAdditive(depth + 1);
                    left = ctx -> lhs.eval(ctx) <= rhs.eval(ctx) ? 1.0F : 0.0F;
                } else if (match(">=")) {
                    Expr lhs = left;
                    Expr rhs = parseAdditive(depth + 1);
                    left = ctx -> lhs.eval(ctx) >= rhs.eval(ctx) ? 1.0F : 0.0F;
                } else if (match("<")) {
                    Expr lhs = left;
                    Expr rhs = parseAdditive(depth + 1);
                    left = ctx -> lhs.eval(ctx) < rhs.eval(ctx) ? 1.0F : 0.0F;
                } else if (match(">")) {
                    Expr lhs = left;
                    Expr rhs = parseAdditive(depth + 1);
                    left = ctx -> lhs.eval(ctx) > rhs.eval(ctx) ? 1.0F : 0.0F;
                } else {
                    break;
                }
            }
            return left;
        }

        Expr parseAdditive(int depth) {
            Expr left = parseMultiplicative(depth + 1);
            while (true) {
                char c = peek();
                if (c == '+') {
                    pos++;
                    Expr lhs = left;
                    Expr rhs = parseMultiplicative(depth + 1);
                    left = ctx -> lhs.eval(ctx) + rhs.eval(ctx);
                } else if (c == '-') {
                    pos++;
                    Expr lhs = left;
                    Expr rhs = parseMultiplicative(depth + 1);
                    left = ctx -> lhs.eval(ctx) - rhs.eval(ctx);
                } else {
                    break;
                }
            }
            return left;
        }

        Expr parseMultiplicative(int depth) {
            Expr left = parseUnary(depth + 1);
            while (true) {
                char c = peek();
                if (c == '*') {
                    pos++;
                    Expr lhs = left;
                    Expr rhs = parseUnary(depth + 1);
                    left = ctx -> lhs.eval(ctx) * rhs.eval(ctx);
                } else if (c == '/') {
                    pos++;
                    Expr lhs = left;
                    Expr rhs = parseUnary(depth + 1);
                    left = ctx -> {
                        float d = rhs.eval(ctx);
                        return Math.abs(d) < 1e-7F ? 0.0F : lhs.eval(ctx) / d;
                    };
                } else if (c == '%') {
                    pos++;
                    Expr lhs = left;
                    Expr rhs = parseUnary(depth + 1);
                    left = ctx -> {
                        float d = rhs.eval(ctx);
                        return Math.abs(d) < 1e-7F ? 0.0F : lhs.eval(ctx) % d;
                    };
                } else {
                    break;
                }
            }
            return left;
        }

        Expr parseUnary(int depth) {
            if (depth > MAX_DEPTH) throw new IllegalArgumentException("Molang depth exceeded");
            char c = peek();
            if (c == '-') {
                pos++;
                Expr inner = parseUnary(depth + 1);
                return ctx -> -inner.eval(ctx);
            }
            if (c == '+') {
                pos++;
                return parseUnary(depth + 1);
            }
            if (c == '!') {
                pos++;
                Expr inner = parseUnary(depth + 1);
                return ctx -> inner.eval(ctx) == 0.0F ? 1.0F : 0.0F;
            }
            return parsePrimary(depth + 1);
        }

        Expr parsePrimary(int depth) {
            char c = peek();
            if (c == '(') {
                pos++;
                Expr inner = parseExpression(depth + 1);
                if (peek() == ')') pos++;
                return inner;
            }
            if ((c >= '0' && c <= '9') || c == '.') {
                return parseNumber();
            }
            if (Character.isLetter(c) || c == '_') {
                return parseIdentifierOrCall(depth);
            }
            return ZERO;
        }

        Expr parseNumber() {
            skipWs();
            int start = pos;
            while (pos < len) {
                char ch = s.charAt(pos);
                if ((ch >= '0' && ch <= '9') || ch == '.') {
                    pos++;
                } else if ((ch == 'e' || ch == 'E') && pos > start) {
                    pos++;
                    if (pos < len && (s.charAt(pos) == '+' || s.charAt(pos) == '-')) pos++;
                } else {
                    break;
                }
            }
            float val = Float.parseFloat(s.substring(start, pos));
            return constant(Float.isFinite(val) ? val : 0.0F);
        }

        Expr parseIdentifierOrCall(int depth) {
            skipWs();
            int start = pos;
            while (pos < len) {
                char ch = s.charAt(pos);
                if (Character.isLetterOrDigit(ch) || ch == '_' || ch == '.') {
                    pos++;
                } else {
                    break;
                }
            }
            String ident = s.substring(start, pos).toLowerCase(Locale.ROOT);

            // Function call?
            if (peek() == '(') {
                pos++;
                List<Expr> args = new ArrayList<>(4);
                if (peek() != ')') {
                    args.add(parseExpression(depth + 1));
                    while (peek() == ',') {
                        pos++;
                        args.add(parseExpression(depth + 1));
                    }
                }
                if (peek() == ')') pos++;
                return resolveFunction(ident, args);
            }

            return resolveVariable(ident);
        }
    }

    private static Expr resolveVariable(String ident) {
        if ("true".equals(ident)) return ONE;
        if ("false".equals(ident)) return ZERO;
        if ("math.pi".equals(ident) || "pi".equals(ident)) return constant((float) Math.PI);

        // Normalize q. -> query.
        String key = ident.startsWith("q.") ? ("query." + ident.substring(2)) : ident;
        return switch (key) {
            case "query.anim_time", "anim_time" -> ctx -> (float) ctx.animTime;
            case "query.life_time", "life_time", "time" -> ctx -> ctx.snapshot != null ? (float) ctx.snapshot.lifeTimeSec() : (float) ctx.animTime;
            case "query.ground_speed" -> ctx -> ctx.snapshot != null ? ctx.snapshot.groundSpeed() : 0.0F;
            case "query.vertical_speed" -> ctx -> ctx.snapshot != null ? ctx.snapshot.verticalSpeed() : 0.0F;
            case "query.modified_distance_moved", "query.limb_swing" -> ctx -> ctx.snapshot != null ? ctx.snapshot.limbSwing() : 0.0F;
            case "query.modified_move_speed", "query.limb_swing_amount" -> ctx -> ctx.snapshot != null ? ctx.snapshot.limbSwingAmount() : 0.0F;
            case "query.head_x_rotation" -> ctx -> ctx.snapshot != null ? ctx.snapshot.headPitchDeg() : 0.0F;
            case "query.head_y_rotation" -> ctx -> ctx.snapshot != null ? ctx.snapshot.headYawDeg() : 0.0F;
            case "query.is_sneaking", "query.is_crouching" -> ctx -> (ctx.snapshot != null && ctx.snapshot.sneaking()) ? 1.0F : 0.0F;
            case "query.is_sprinting" -> ctx -> (ctx.snapshot != null && ctx.snapshot.sprinting()) ? 1.0F : 0.0F;
            case "query.is_on_ground" -> ctx -> (ctx.snapshot != null && ctx.snapshot.onGround()) ? 1.0F : 0.0F;
            case "query.is_in_water" -> ctx -> (ctx.snapshot != null && ctx.snapshot.inWater()) ? 1.0F : 0.0F;
            case "query.is_swimming" -> ctx -> (ctx.snapshot != null && ctx.snapshot.swimming()) ? 1.0F : 0.0F;
            case "query.is_gliding", "query.is_fall_flying" -> ctx -> (ctx.snapshot != null && ctx.snapshot.gliding()) ? 1.0F : 0.0F;
            case "query.is_riding" -> ctx -> (ctx.snapshot != null && ctx.snapshot.riding()) ? 1.0F : 0.0F;
            case "query.is_sleeping" -> ctx -> (ctx.snapshot != null && ctx.snapshot.sleeping()) ? 1.0F : 0.0F;
            case "query.is_using_item" -> ctx -> (ctx.snapshot != null && ctx.snapshot.usingItem()) ? 1.0F : 0.0F;
            case "query.is_first_person" -> ctx -> (ctx.snapshot != null && ctx.snapshot.firstPerson()) ? 1.0F : 0.0F;
            case "query.health" -> ctx -> ctx.snapshot != null ? ctx.snapshot.health() : 20.0F;
            case "query.max_health" -> ctx -> ctx.snapshot != null ? ctx.snapshot.maxHealth() : 20.0F;
            case "query.hurt_time" -> ctx -> ctx.snapshot != null ? ctx.snapshot.hurtTime() : 0.0F;
            case "query.swing_progress", "query.attack_time" -> ctx -> ctx.snapshot != null ? ctx.snapshot.swingProgress() : 0.0F;
            default -> ZERO;
        };
    }

    private static Expr resolveFunction(String name, List<Expr> args) {
        String fn = name.startsWith("math.") ? name.substring(5) : name;
        Expr a0 = !args.isEmpty() ? args.get(0) : ZERO;
        Expr a1 = args.size() > 1 ? args.get(1) : ZERO;
        Expr a2 = args.size() > 2 ? args.get(2) : ZERO;

        return switch (fn) {
            // Bedrock / Blockbench Molang trig functions operate in DEGREES
            case "sin" -> ctx -> (float) Math.sin(a0.eval(ctx) * DEG_TO_RAD);
            case "cos" -> ctx -> (float) Math.cos(a0.eval(ctx) * DEG_TO_RAD);
            case "tan" -> ctx -> (float) Math.tan(a0.eval(ctx) * DEG_TO_RAD);
            case "asin" -> ctx -> (float) (Math.asin(Math.clamp(a0.eval(ctx), -1.0F, 1.0F)) * RAD_TO_DEG);
            case "acos" -> ctx -> (float) (Math.acos(Math.clamp(a0.eval(ctx), -1.0F, 1.0F)) * RAD_TO_DEG);
            case "atan" -> ctx -> (float) (Math.atan(a0.eval(ctx)) * RAD_TO_DEG);
            case "atan2" -> ctx -> (float) (Math.atan2(a0.eval(ctx), a1.eval(ctx)) * RAD_TO_DEG);
            case "abs" -> ctx -> Math.abs(a0.eval(ctx));
            case "floor" -> ctx -> (float) Math.floor(a0.eval(ctx));
            case "ceil" -> ctx -> (float) Math.ceil(a0.eval(ctx));
            case "round" -> ctx -> (float) Math.round(a0.eval(ctx));
            case "trunc" -> ctx -> (float) (int) a0.eval(ctx);
            case "sqrt" -> ctx -> (float) Math.sqrt(Math.max(0.0F, a0.eval(ctx)));
            case "exp" -> ctx -> (float) Math.exp(Math.clamp(a0.eval(ctx), -20.0F, 20.0F));
            case "ln" -> ctx -> (float) Math.log(Math.max(1e-6F, a0.eval(ctx)));
            case "pow" -> ctx -> {
                float r = (float) Math.pow(a0.eval(ctx), a1.eval(ctx));
                return Float.isFinite(r) ? r : 0.0F;
            };
            case "min" -> ctx -> Math.min(a0.eval(ctx), a1.eval(ctx));
            case "max" -> ctx -> Math.max(a0.eval(ctx), a1.eval(ctx));
            case "mod" -> ctx -> {
                float d = a1.eval(ctx);
                return Math.abs(d) < 1e-7F ? 0.0F : a0.eval(ctx) % d;
            };
            case "clamp" -> ctx -> {
                float lo = a1.eval(ctx);
                float hi = a2.eval(ctx);
                return Math.clamp(a0.eval(ctx), Math.min(lo, hi), Math.max(lo, hi));
            };
            case "lerp" -> ctx -> {
                float x = a0.eval(ctx);
                float y = a1.eval(ctx);
                float t = a2.eval(ctx);
                return x + (y - x) * t;
            };
            case "hermite_blend" -> ctx -> {
                float t = Math.clamp(a0.eval(ctx), 0.0F, 1.0F);
                return 3.0F * t * t - 2.0F * t * t * t;
            };
            case "sign" -> ctx -> Math.signum(a0.eval(ctx));
            case "to_rad", "torad" -> ctx -> (float) (a0.eval(ctx) * DEG_TO_RAD);
            case "to_deg", "todeg" -> ctx -> (float) (a0.eval(ctx) * RAD_TO_DEG);
            default -> ZERO;
        };
    }
}
