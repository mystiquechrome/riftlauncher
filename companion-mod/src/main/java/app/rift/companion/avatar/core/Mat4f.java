package app.rift.companion.avatar.core;

/**
 * Lightweight, allocation-conscious 4x4 float matrix for pure-Java skeletal math
 * in Blockbench's right-handed Y-up coordinate space.
 * <p>
 * Column-major layout: element (row r, col c) is stored at index {@code c * 4 + r}.
 * Zero Minecraft / JOML dependencies so this core can be shared across any MC version or loader.
 */
public final class Mat4f {
    public final float[] m = new float[16];

    public Mat4f() {
        setIdentity();
    }

    public Mat4f(Mat4f other) {
        System.arraycopy(other.m, 0, this.m, 0, 16);
    }

    public Mat4f setIdentity() {
        for (int i = 0; i < 16; i++) m[i] = 0.0F;
        m[0] = 1.0F;
        m[5] = 1.0F;
        m[10] = 1.0F;
        m[15] = 1.0F;
        return this;
    }

    public Mat4f set(Mat4f other) {
        System.arraycopy(other.m, 0, this.m, 0, 16);
        return this;
    }

    public Mat4f copy() {
        return new Mat4f(this);
    }

    public Mat4f translate(float tx, float ty, float tz) {
        if (tx == 0.0F && ty == 0.0F && tz == 0.0F) return this;
        m[12] += m[0] * tx + m[4] * ty + m[8] * tz;
        m[13] += m[1] * tx + m[5] * ty + m[9] * tz;
        m[14] += m[2] * tx + m[6] * ty + m[10] * tz;
        m[15] += m[3] * tx + m[7] * ty + m[11] * tz;
        return this;
    }

    public Mat4f scale(float sx, float sy, float sz) {
        if (sx == 1.0F && sy == 1.0F && sz == 1.0F) return this;
        m[0] *= sx;  m[1] *= sx;  m[2] *= sx;  m[3] *= sx;
        m[4] *= sy;  m[5] *= sy;  m[6] *= sy;  m[7] *= sy;
        m[8] *= sz;  m[9] *= sz;  m[10] *= sz; m[11] *= sz;
        return this;
    }

    public Mat4f rotateXRad(float rad) {
        if (rad == 0.0F) return this;
        float c = (float) Math.cos(rad);
        float s = (float) Math.sin(rad);
        float m4 = m[4], m5 = m[5], m6 = m[6], m7 = m[7];
        float m8 = m[8], m9 = m[9], m10 = m[10], m11 = m[11];
        m[4] = m4 * c + m8 * s;
        m[5] = m5 * c + m9 * s;
        m[6] = m6 * c + m10 * s;
        m[7] = m7 * c + m11 * s;
        m[8] = m8 * c - m4 * s;
        m[9] = m9 * c - m5 * s;
        m[10] = m10 * c - m6 * s;
        m[11] = m11 * c - m7 * s;
        return this;
    }

    public Mat4f rotateYRad(float rad) {
        if (rad == 0.0F) return this;
        float c = (float) Math.cos(rad);
        float s = (float) Math.sin(rad);
        float m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3];
        float m8 = m[8], m9 = m[9], m10 = m[10], m11 = m[11];
        m[0] = m0 * c - m8 * s;
        m[1] = m1 * c - m9 * s;
        m[2] = m2 * c - m10 * s;
        m[3] = m3 * c - m11 * s;
        m[8] = m0 * s + m8 * c;
        m[9] = m1 * s + m9 * c;
        m[10] = m2 * s + m10 * c;
        m[11] = m3 * s + m11 * c;
        return this;
    }

    public Mat4f rotateZRad(float rad) {
        if (rad == 0.0F) return this;
        float c = (float) Math.cos(rad);
        float s = (float) Math.sin(rad);
        float m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3];
        float m4 = m[4], m5 = m[5], m6 = m[6], m7 = m[7];
        m[0] = m0 * c + m4 * s;
        m[1] = m1 * c + m5 * s;
        m[2] = m2 * c + m6 * s;
        m[3] = m3 * c + m7 * s;
        m[4] = m4 * c - m0 * s;
        m[5] = m5 * c - m1 * s;
        m[6] = m6 * c - m2 * s;
        m[7] = m7 * c - m3 * s;
        return this;
    }

    /**
     * Blockbench / Figura ZYX Euler rotation in degrees: {@code Rz(rz) * Ry(ry) * Rx(rx)}.
     */
    public Mat4f rotateZYXDeg(float rxDeg, float ryDeg, float rzDeg) {
        final float toRad = (float) (Math.PI / 180.0);
        if (rzDeg != 0.0F) rotateZRad(rzDeg * toRad);
        if (ryDeg != 0.0F) rotateYRad(ryDeg * toRad);
        if (rxDeg != 0.0F) rotateXRad(rxDeg * toRad);
        return this;
    }

    /** Transforms point (x, y, z, 1) and writes into out[offset..offset+2]. */
    public void transformPoint(float x, float y, float z, float[] out, int offset) {
        out[offset]     = m[0] * x + m[4] * y + m[8] * z + m[12];
        out[offset + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        out[offset + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    }

    /**
     * Transforms a normal vector by the upper-left 3x3 cofactor (inverse-transpose) matrix
     * and normalizes it, handling non-uniform scaling correctly.
     */
    public void transformNormal(float nx, float ny, float nz, float[] out, int offset) {
        // Cofactors of upper-left 3x3
        float a00 = m[0], a01 = m[4], a02 = m[8];
        float a10 = m[1], a11 = m[5], a12 = m[9];
        float a20 = m[2], a21 = m[6], a22 = m[10];

        float c00 = a11 * a22 - a12 * a21;
        float c01 = a12 * a20 - a10 * a22;
        float c02 = a10 * a21 - a11 * a20;

        float c10 = a02 * a21 - a01 * a22;
        float c11 = a00 * a22 - a02 * a20;
        float c12 = a01 * a20 - a00 * a21;

        float c20 = a01 * a12 - a02 * a11;
        float c21 = a02 * a10 - a00 * a12;
        float c22 = a00 * a11 - a01 * a10;

        float rx = c00 * nx + c10 * ny + c20 * nz;
        float ry = c01 * nx + c11 * ny + c21 * nz;
        float rz = c02 * nx + c12 * ny + c22 * nz;

        float len = (float) Math.sqrt(rx * rx + ry * ry + rz * rz);
        if (len > 1.0e-6F) {
            float inv = 1.0F / len;
            out[offset]     = rx * inv;
            out[offset + 1] = ry * inv;
            out[offset + 2] = rz * inv;
        } else {
            out[offset]     = 0.0F;
            out[offset + 1] = 1.0F;
            out[offset + 2] = 0.0F;
        }
    }

    /** Returns determinant of upper-left 3x3 (negative when mirrored via negative scale). */
    public float det3x3() {
        return m[0] * (m[5] * m[10] - m[9] * m[6])
             - m[4] * (m[1] * m[10] - m[9] * m[2])
             + m[8] * (m[1] * m[6]  - m[5] * m[2]);
    }
}
