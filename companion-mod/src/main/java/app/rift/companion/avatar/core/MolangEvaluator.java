package app.rift.companion.avatar.core;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Safe, cycle-free recursive-descent Molang parser and compiler (Pure Java).
 * <p>
 * Expressions are compiled once at model load time into lightweight functional AST nodes
 * ({@link Expr}) so per-frame animation evaluation allocates zero strings or objects.
 * <p>
 * Supports:
 * - Numeric literals, {@code true}, {@code false}, {@code math.pi}, {@code math.tau}
 * - Arithmetic: {@code + - * / %}, unary {@code - ! +}
 * - Comparisons & logic: {@code == != < <= > >= && ||}
 * - Ternary: {@code cond ? a : b}
 * - Linear multi-statement temp assignments: {@code t.x = ...; return t.x * 2;} (max 16 statements, strictly cycle-free)
 * - {@code math.*} functions (Blockbench/Bedrock convention: {@code sin/cos/tan} take DEGREES!)
 * - {@code query.*} / {@code q.*} gameplay & animation queries (including string-tag checks like {@code q.nearby_emote_has_tag('dance')})
 * - {@code variable.*} / {@code v.*} stateful smoothed/spring variables and {@code temp.*} / {@code t.*} scratch variables
 */
public final class MolangEvaluator {
    private static final int MAX_EXPR_LENGTH = 1024;
    private static final int MAX_DEPTH = 32;
    private static final int MAX_STATEMENTS = 16;
    private static final double DEG_TO_RAD = Math.PI / 180.0;
    private static final double RAD_TO_DEG = 180.0 / Math.PI;

    @FunctionalInterface
    public interface Expr {
        float eval(EvalContext ctx);
    }

    public static final class EvalContext {
        public double animTime;
        public double stateTime;
        public double emoteTime;
        public boolean emoting;
        public List<String> emoteTags = List.of();
        public PlayerSnapshot snapshot;
        public Map<String, Float> vars;
        public Map<String, Float> temps;

        public EvalContext(double animTime, PlayerSnapshot snapshot) {
            this.animTime = animTime;
            this.snapshot = snapshot;
        }

        public EvalContext(
                double animTime,
                double stateTime,
                double emoteTime,
                boolean emoting,
                PlayerSnapshot snapshot,
                Map<String, Float> vars
        ) {
            this.animTime = animTime;
            this.stateTime = stateTime;
            this.emoteTime = emoteTime;
            this.emoting = emoting;
            this.snapshot = snapshot;
            this.vars = vars;
        }

        public float getVar(String key) {
            if (vars == null) return 0.0F;
            Float v = vars.get(key);
            return v != null ? v : 0.0F;
        }

        public void setVar(String key, float value) {
            if (vars != null && Float.isFinite(value)) {
                vars.put(key, value);
            }
        }

        public float getTemp(String key) {
            if (temps == null) return 0.0F;
            Float v = temps.get(key);
            return v != null ? v : 0.0F;
        }

        public void setTemp(String key, float value) {
            if (temps == null) {
                temps = new HashMap<>(4);
            }
            temps.put(key, Float.isFinite(value) ? value : 0.0F);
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
     * Compiles a Molang expression (or multi-statement sequence) into an {@link Expr}.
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
            Expr expr = parser.parseProgram();
            return expr != null ? expr : constant(fallback);
        } catch (Throwable ignored) {
            return constant(fallback);
        }
    }

    private sealed interface Arg permits ExprArg, StringArg {}
    private record ExprArg(Expr expr) implements Arg {}
    private record StringArg(String text) implements Arg {}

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

        boolean matchKeyword(String kw) {
            skipWs();
            int n = kw.length();
            if (pos + n <= len && s.regionMatches(true, pos, kw, 0, n)) {
                if (pos + n == len || (!Character.isLetterOrDigit(s.charAt(pos + n)) && s.charAt(pos + n) != '_')) {
                    pos += n;
                    return true;
                }
            }
            return false;
        }

        Expr parseProgram() {
            List<Expr> statements = new ArrayList<>(2);
            while (pos < len && statements.size() < MAX_STATEMENTS) {
                skipWs();
                if (pos >= len) break;
                if (s.charAt(pos) == ';') {
                    pos++;
                    continue;
                }
                if (matchKeyword("return")) {
                    statements.add(parseExpression(0));
                    while (peek() == ';') pos++;
                    break;
                }
                // Check for assignment: t.<name> = <expr> or temp.<name> = <expr>
                int savedPos = pos;
                Expr assignment = tryParseTempAssignment();
                if (assignment != null) {
                    statements.add(assignment);
                } else {
                    pos = savedPos;
                    statements.add(parseExpression(0));
                }
                if (peek() == ';') {
                    pos++;
                } else {
                    break;
                }
            }
            if (statements.isEmpty()) return null;
            if (statements.size() == 1) return statements.get(0);
            List<Expr> compiled = List.copyOf(statements);
            return ctx -> {
                float last = 0.0F;
                for (Expr st : compiled) {
                    last = st.eval(ctx);
                }
                return last;
            };
        }

        Expr tryParseTempAssignment() {
            skipWs();
            int start = pos;
            while (pos < len) {
                char ch = s.charAt(pos);
                if (Character.isLetterOrDigit(ch) || ch == '_' || ch == '.') pos++;
                else break;
            }
            if (pos == start) return null;
            String ident = s.substring(start, pos).toLowerCase(Locale.ROOT);
            String tempKey = null;
            if (ident.startsWith("t.")) tempKey = ident.substring(2);
            else if (ident.startsWith("temp.")) tempKey = ident.substring(5);
            if (tempKey == null || tempKey.isEmpty()) return null;

            skipWs();
            // Match single '=' (not '==')
            if (pos < len && s.charAt(pos) == '=' && (pos + 1 >= len || s.charAt(pos + 1) != '=')) {
                pos++;
                Expr rhs = parseExpression(0);
                final String key = tempKey;
                return ctx -> {
                    float val = rhs.eval(ctx);
                    ctx.setTemp(key, val);
                    return val;
                };
            }
            return null;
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

        String parseStringLiteral() {
            skipWs();
            char quote = s.charAt(pos++);
            StringBuilder sb = new StringBuilder();
            while (pos < len && s.charAt(pos) != quote) {
                char ch = s.charAt(pos++);
                if (ch == '\\' && pos < len) {
                    sb.append(s.charAt(pos++));
                } else {
                    sb.append(ch);
                }
            }
            if (pos < len && s.charAt(pos) == quote) pos++;
            return sb.toString();
        }

        Arg parseCallArg(int depth) {
            char c = peek();
            if (c == '\'' || c == '"') {
                return new StringArg(parseStringLiteral());
            }
            return new ExprArg(parseExpression(depth + 1));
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
                List<Arg> args = new ArrayList<>(4);
                if (peek() != ')') {
                    args.add(parseCallArg(depth));
                    while (peek() == ',') {
                        pos++;
                        args.add(parseCallArg(depth));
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
        if ("math.tau".equals(ident) || "tau".equals(ident)) return constant((float) (Math.PI * 2.0));

        // Stateful variables: v.<name> / variable.<name>
        if (ident.startsWith("v.")) {
            String varKey = ident.substring(2);
            return ctx -> ctx.getVar(varKey);
        }
        if (ident.startsWith("variable.")) {
            String varKey = ident.substring(9);
            return ctx -> ctx.getVar(varKey);
        }
        // Scratch temp variables: t.<name> / temp.<name>
        if (ident.startsWith("t.")) {
            String tempKey = ident.substring(2);
            return ctx -> ctx.getTemp(tempKey);
        }
        if (ident.startsWith("temp.")) {
            String tempKey = ident.substring(5);
            return ctx -> ctx.getTemp(tempKey);
        }

        // Normalize q. -> query.
        String key = ident.startsWith("q.") ? ("query." + ident.substring(2)) : ident;
        return switch (key) {
            case "query.anim_time", "anim_time" -> ctx -> (float) ctx.animTime;
            case "query.state_time", "state_time" -> ctx -> (float) ctx.stateTime;
            case "query.emote_time", "emote_time" -> ctx -> (float) ctx.emoteTime;
            case "query.is_emoting" -> ctx -> ctx.emoting ? 1.0F : 0.0F;
            case "query.life_time", "life_time", "time" -> ctx -> ctx.snapshot != null ? (float) ctx.snapshot.lifeTimeSec() : (float) ctx.animTime;
            case "query.delta_time", "query.dt", "delta_time" -> ctx -> ctx.snapshot != null ? ctx.snapshot.deltaTimeSec() : (1.0F / 60.0F);
            case "query.ground_speed" -> ctx -> ctx.snapshot != null ? ctx.snapshot.groundSpeed() : 0.0F;
            case "query.vertical_speed" -> ctx -> ctx.snapshot != null ? ctx.snapshot.verticalSpeed() : 0.0F;
            case "query.forward_speed" -> ctx -> ctx.snapshot != null ? ctx.snapshot.forwardSpeed() : 0.0F;
            case "query.strafe_speed" -> ctx -> ctx.snapshot != null ? ctx.snapshot.strafeSpeed() : 0.0F;
            case "query.modified_distance_moved", "query.limb_swing" -> ctx -> ctx.snapshot != null ? ctx.snapshot.limbSwing() : 0.0F;
            case "query.modified_move_speed", "query.limb_swing_amount" -> ctx -> ctx.snapshot != null ? ctx.snapshot.limbSwingAmount() : 0.0F;
            case "query.head_x_rotation" -> ctx -> ctx.snapshot != null ? ctx.snapshot.headPitchDeg() : 0.0F;
            case "query.head_y_rotation" -> ctx -> ctx.snapshot != null ? ctx.snapshot.headYawDeg() : 0.0F;
            case "query.body_yaw", "query.body_y_rotation" -> ctx -> ctx.snapshot != null ? ctx.snapshot.bodyYawDeg() : 0.0F;
            case "query.yaw_velocity", "query.body_yaw_speed" -> ctx -> ctx.snapshot != null ? ctx.snapshot.yawVelocityDegPerSec() : 0.0F;
            case "query.is_sneaking", "query.is_crouching" -> ctx -> (ctx.snapshot != null && ctx.snapshot.sneaking()) ? 1.0F : 0.0F;
            case "query.is_sprinting" -> ctx -> (ctx.snapshot != null && ctx.snapshot.sprinting()) ? 1.0F : 0.0F;
            case "query.is_moving" -> ctx -> (ctx.snapshot != null && ctx.snapshot.isMoving()) ? 1.0F : 0.0F;
            case "query.is_on_ground" -> ctx -> (ctx.snapshot != null && ctx.snapshot.onGround()) ? 1.0F : 0.0F;
            case "query.is_in_water" -> ctx -> (ctx.snapshot != null && ctx.snapshot.inWater()) ? 1.0F : 0.0F;
            case "query.is_swimming" -> ctx -> (ctx.snapshot != null && ctx.snapshot.swimming()) ? 1.0F : 0.0F;
            case "query.is_gliding", "query.is_fall_flying" -> ctx -> (ctx.snapshot != null && ctx.snapshot.gliding()) ? 1.0F : 0.0F;
            case "query.is_riding" -> ctx -> (ctx.snapshot != null && ctx.snapshot.riding()) ? 1.0F : 0.0F;
            case "query.is_sleeping" -> ctx -> (ctx.snapshot != null && ctx.snapshot.sleeping()) ? 1.0F : 0.0F;
            case "query.is_using_item" -> ctx -> (ctx.snapshot != null && ctx.snapshot.usingItem()) ? 1.0F : 0.0F;
            case "query.is_eating" -> ctx -> (ctx.snapshot != null && ctx.snapshot.eating()) ? 1.0F : 0.0F;
            case "query.is_blocking" -> ctx -> (ctx.snapshot != null && ctx.snapshot.blocking()) ? 1.0F : 0.0F;
            case "query.is_climbing" -> ctx -> (ctx.snapshot != null && ctx.snapshot.climbing()) ? 1.0F : 0.0F;
            case "query.is_in_rain" -> ctx -> (ctx.snapshot != null && ctx.snapshot.inRain()) ? 1.0F : 0.0F;
            case "query.is_on_fire" -> ctx -> (ctx.snapshot != null && ctx.snapshot.onFire()) ? 1.0F : 0.0F;
            case "query.is_holding_item", "query.is_holding_main_hand" -> ctx -> (ctx.snapshot != null && ctx.snapshot.holdingMainHand()) ? 1.0F : 0.0F;
            case "query.is_holding_off_hand" -> ctx -> (ctx.snapshot != null && ctx.snapshot.holdingOffHand()) ? 1.0F : 0.0F;
            case "query.is_gui_open" -> ctx -> (ctx.snapshot != null && ctx.snapshot.guiOpen()) ? 1.0F : 0.0F;
            case "query.is_first_person" -> ctx -> (ctx.snapshot != null && ctx.snapshot.firstPerson()) ? 1.0F : 0.0F;
            case "query.health" -> ctx -> ctx.snapshot != null ? ctx.snapshot.health() : 20.0F;
            case "query.max_health" -> ctx -> ctx.snapshot != null ? ctx.snapshot.maxHealth() : 20.0F;
            case "query.health_ratio" -> ctx -> ctx.snapshot != null ? ctx.snapshot.healthRatio() : 1.0F;
            case "query.hurt_time" -> ctx -> ctx.snapshot != null ? ctx.snapshot.hurtTime() : 0.0F;
            case "query.is_hurt" -> ctx -> (ctx.snapshot != null && ctx.snapshot.hurtTime() > 0.0F) ? 1.0F : 0.0F;
            case "query.swing_progress", "query.attack_time" -> ctx -> ctx.snapshot != null ? ctx.snapshot.swingProgress() : 0.0F;
            case "query.time_of_day" -> ctx -> ctx.snapshot != null ? ctx.snapshot.timeOfDay() : 0.25F;
            case "query.has_nearby_emote" -> ctx -> (ctx.snapshot != null && ctx.snapshot.hasNearbyEmote()) ? 1.0F : 0.0F;
            case "query.nearby_emote_distance" -> ctx -> ctx.snapshot != null ? ctx.snapshot.nearbyEmoteDistance() : Float.POSITIVE_INFINITY;
            default -> ZERO;
        };
    }

    private static Expr exprAt(List<Arg> args, int idx) {
        if (idx >= args.size()) return ZERO;
        return args.get(idx) instanceof ExprArg ea ? ea.expr() : ZERO;
    }

    private static String stringAt(List<Arg> args, int idx) {
        if (idx >= args.size()) return "";
        return args.get(idx) instanceof StringArg sa ? sa.text() : "";
    }

    private static Expr resolveFunction(String name, List<Arg> args) {
        // Query functions with string arguments
        String qKey = name.startsWith("q.") ? ("query." + name.substring(2)) : name;
        if ("query.emote_has_tag".equals(qKey)) {
            String tag = stringAt(args, 0);
            if (tag.isBlank()) return ZERO;
            return ctx -> {
                for (String active : ctx.emoteTags) {
                    if (tag.equalsIgnoreCase(active)) return 1.0F;
                }
                return 0.0F;
            };
        }
        if ("query.nearby_emote_has_tag".equals(qKey) || "query.has_nearby_emote_tag".equals(qKey)) {
            String tag = stringAt(args, 0);
            if (tag.isBlank()) return ZERO;
            return ctx -> (ctx.snapshot != null && ctx.snapshot.nearbyEmoteHasTag(tag)) ? 1.0F : 0.0F;
        }

        String fn = name.startsWith("math.") ? name.substring(5) : name;
        Expr a0 = exprAt(args, 0);
        Expr a1 = exprAt(args, 1);
        Expr a2 = exprAt(args, 2);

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
            case "lerprotate" -> ctx -> {
                float a = a0.eval(ctx);
                float b = a1.eval(ctx);
                float t = a2.eval(ctx);
                float diff = ((b - a + 540.0F) % 360.0F) - 180.0F;
                return a + diff * t;
            };
            case "hermite_blend", "ease_in_out" -> ctx -> {
                float t = Math.clamp(a0.eval(ctx), 0.0F, 1.0F);
                return 3.0F * t * t - 2.0F * t * t * t;
            };
            case "smoothstep" -> ctx -> {
                float e0 = a0.eval(ctx);
                float e1 = a1.eval(ctx);
                float x = a2.eval(ctx);
                float span = e1 - e0;
                if (Math.abs(span) < 1e-6F) return x >= e1 ? 1.0F : 0.0F;
                float t = Math.clamp((x - e0) / span, 0.0F, 1.0F);
                return t * t * (3.0F - 2.0F * t);
            };
            case "ease_in" -> ctx -> {
                float t = Math.clamp(a0.eval(ctx), 0.0F, 1.0F);
                return t * t;
            };
            case "ease_out" -> ctx -> {
                float t = Math.clamp(a0.eval(ctx), 0.0F, 1.0F);
                return 1.0F - (1.0F - t) * (1.0F - t);
            };
            case "hash" -> ctx -> {
                float v = a0.eval(ctx);
                double s = Math.sin(v * 12.9898 + 78.233) * 43758.5453;
                return (float) (s - Math.floor(s));
            };
            case "sign" -> ctx -> Math.signum(a0.eval(ctx));
            case "to_rad", "torad" -> ctx -> (float) (a0.eval(ctx) * DEG_TO_RAD);
            case "to_deg", "todeg" -> ctx -> (float) (a0.eval(ctx) * RAD_TO_DEG);
            default -> ZERO;
        };
    }
}
