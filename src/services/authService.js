import {
  fail,
  getAuthenticatedUserId,
  isValidEmail,
  normalizeError,
  ok,
  validatePasswordStrength,
  withClient,
} from './serviceHelpers.js';
import { supabase } from './supabaseClient.js';

export async function signUp({ email, password, fullName, phone = '', campusLocation = '' }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(fullName || '').trim();

  if (!cleanName || cleanName.length < 2) {
    return fail('Full name must be at least 2 characters.');
  }
  if (!isValidEmail(cleanEmail)) {
    return fail('Please provide a valid email address.');
  }
  const passwordError = validatePasswordStrength(password);
  if (passwordError) return fail(passwordError);

  return withClient(async (client) => {
    const { data, error } = await client.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: { full_name: cleanName },
      },
    });

    if (error) return normalizeError(error, 'Registration failed.');

    if (data?.user && (phone || campusLocation)) {
      await client
        .from('profiles')
        .update({
          phone: phone ? phone.trim() : null,
          campus_location: campusLocation ? campusLocation.trim() : null,
        })
        .eq('id', data.user.id);
    }

    return ok({ user: data.user, session: data.session });
  });
}

export async function signIn({ email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!isValidEmail(cleanEmail)) return fail('Please enter a valid email address.');
  if (!password) return fail('Password is required.');

  return withClient(async (client) => {
    const { data, error } = await client.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });
    if (error) return normalizeError(error, 'Invalid email or password.');

    const { data: profile, error: profileError } = await client
      .from('profiles')
      .select('*')
      .eq('id', data.user.id)
      .maybeSingle();

    if (profileError) return normalizeError(profileError, 'Unable to load user profile.');
    if (profile?.account_status === 'suspended') {
      await client.auth.signOut();
      return fail('Your account has been suspended. Please contact an administrator.');
    }

    return ok({ user: data.user, session: data.session, profile });
  });
}

export async function signOut() {
  return withClient(async (client) => {
    const { error } = await client.auth.signOut();
    if (error) return normalizeError(error, 'Failed to sign out.');
    return ok(true);
  });
}

export async function getCurrentSession() {
  return withClient(async (client) => {
    const { data, error } = await client.auth.getSession();
    if (error) return normalizeError(error, 'Unable to retrieve session.');
    return ok(data.session);
  });
}

export async function getCurrentProfile() {
  return withClient(async (client) => {
    const { userId, error: authError } = await getAuthenticatedUserId(client);
    if (authError) return authError;

    const { data, error } = await client
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (error) return normalizeError(error, 'Unable to fetch profile.');
    if (!data) return fail('User profile not found.');
    return ok(data);
  });
}

export async function updateProfile({ fullName, phone, campusLocation, profileImageUrl }) {
  const cleanName = String(fullName || '').trim();
  if (cleanName.length < 2) {
    return fail('Full name must be at least 2 characters.');
  }

  return withClient(async (client) => {
    const { userId, error: authError } = await getAuthenticatedUserId(client);
    if (authError) return authError;

    const payload = {
      full_name: cleanName,
      phone: phone ? String(phone).trim() : null,
      campus_location: campusLocation ? String(campusLocation).trim() : null,
    };
    if (profileImageUrl !== undefined) {
      payload.profile_image_url = profileImageUrl || null;
    }

    const { data, error } = await client
      .from('profiles')
      .update(payload)
      .eq('id', userId)
      .select('*')
      .single();

    if (error) return normalizeError(error, 'Unable to update profile.');
    return ok(data);
  });
}

export async function updateProfileImage(profileImageUrl) {
  return withClient(async (client) => {
    const { userId, error: authError } = await getAuthenticatedUserId(client);
    if (authError) return authError;

    const { data, error } = await client
      .from('profiles')
      .update({ profile_image_url: profileImageUrl || null })
      .eq('id', userId)
      .select('*')
      .single();

    if (error) return normalizeError(error, 'Unable to update profile image.');
    return ok(data);
  });
}

export async function changePassword({ currentPassword, newPassword, confirmPassword }) {
  if (!currentPassword) {
    return fail('Current password is required.');
  }
  const passwordError = validatePasswordStrength(newPassword);
  if (passwordError) return fail(passwordError);
  if (newPassword !== confirmPassword) {
    return fail('Password confirmation does not match.');
  }
  if (newPassword === currentPassword) {
    return fail('New password must be different from your current password.');
  }

  return withClient(async (client) => {
    const { data: userData, error: userError } = await client.auth.getUser();
    const email = userData?.user?.email;
    if (userError || !email) {
      return fail('Authentication required.', userError?.code);
    }

    const { error: verifyError } = await client.auth.signInWithPassword({
      email,
      password: currentPassword,
    });
    if (verifyError) {
      return fail('Current password is incorrect.', verifyError.code);
    }

    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) return normalizeError(error, 'Unable to update password.');
    return ok(true);
  });
}

export function onAuthStateChange(callback) {
  if (!supabase) {
    return { data: { subscription: { unsubscribe: () => {} } } };
  }
  return supabase.auth.onAuthStateChange(callback);
}
